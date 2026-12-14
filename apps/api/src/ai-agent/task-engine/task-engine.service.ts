import { BadRequestException, HttpException, Inject, Injectable } from '@nestjs/common';
import { Command, END, START, StateGraph } from '@langchain/langgraph';
import { randomUUID } from 'node:crypto';
import type { AgentTaskApproval, AgentTaskDetail, AgentTaskStatus, AgentTaskSummary, AgentTaskTemplate, ToolContext, WriteApprovalDecisionResult } from '@internship/ai-contracts';
import { AiCoreService } from '../application/core.service';
import { AiCacheService } from '../infrastructure/ai-cache.service';
import { AiDatabase } from '../infrastructure/ai-database';
import { RedisTaskCheckpointer } from '../infrastructure/redis-checkpointer';
import { ToolPolicyService } from '../tools/tool-policy.service';
import { AgentStateAnnotation, type AgentState } from './agent-state';
import type { AgentTaskListDto } from './task-engine.dto';
import { TaskNodesService } from './task-nodes.service';
import { TaskTemplateService } from './task-template.service';

type ResumeDecision={decision:'approved'|'rejected';status:WriteApprovalDecisionResult['status'];approvalId:string;result?:unknown};
@Injectable()
export class TaskEngineService {
 constructor(@Inject(AiDatabase)private readonly db:AiDatabase,@Inject(AiCacheService)private readonly cache:AiCacheService,@Inject(AiCoreService)private readonly core:AiCoreService,@Inject(ToolPolicyService)readonly policy:ToolPolicyService,@Inject(TaskTemplateService)readonly templates:TaskTemplateService,@Inject(TaskNodesService)private readonly nodes:TaskNodesService){}
 private graph(ctx:ToolContext,taskId:string){
  const scope=this.core.scopes.forUser(ctx.userId),checkpointer=new RedisTaskCheckpointer(this.cache,scope,taskId,()=>this.core.find('tasks',scope,taskId),86400);
  return new StateGraph(AgentStateAnnotation)
   .addNode('intentNode',state=>this.nodes.intent(state))
   .addNode('permissionNode',state=>this.nodes.permission(state))
   .addNode('toolNode',state=>this.nodes.tool(state))
   .addNode('approvalLevelOneNode',state=>this.nodes.approval(state,1))
   .addNode('approvalLevelTwoNode',state=>this.nodes.approval(state,2))
   .addNode('snapshotNode',state=>this.nodes.snapshot(state))
   .addNode('resultNode',state=>this.nodes.result(state))
   .addEdge(START,'intentNode').addEdge('intentNode','permissionNode').addEdge('permissionNode','toolNode').addEdge('toolNode','approvalLevelOneNode')
   .addConditionalEdges('approvalLevelOneNode',state=>['rejected','expired','failed'].includes(state.approvalStatus)?END:state.requiredApprovals===2?'approvalLevelTwoNode':'snapshotNode')
   .addConditionalEdges('approvalLevelTwoNode',state=>['rejected','expired','failed'].includes(state.approvalStatus)?END:'snapshotNode')
   .addEdge('snapshotNode','resultNode').addEdge('resultNode',END).compile({checkpointer});
 }
 private config(taskId:string){return{configurable:{thread_id:taskId}};}
 async start(ctx:ToolContext,template:AgentTaskTemplate,input:Record<string,unknown>,sessionId?:string){
  const definition=this.templates.get(template),parameters=this.templates.validate(template,input),scoped=this.policy.scopedContext(this.policy.context(ctx.userId,ctx.ip));for(const permission of definition.permissions)this.policy.require(scoped,permission);
  const scope=this.core.scopes.forUser(ctx.userId);if(sessionId)await this.core.find('sessions',scope,sessionId);
  const taskId=randomUUID(),steps=this.templates.steps(definition),initial:AgentState={taskId,sessionId:sessionId??null,template,user:{userId:ctx.userId,tenantId:ctx.tenantId,ip:ctx.ip},intent:definition.intent,input:parameters,writeTool:definition.writeTool,writeParameters:{},requiredApprovals:definition.requiredApprovals,completedApprovalLevel:0,approval:null,approvalStatus:'',currentNode:null,progress:0,steps,toolResults:{},snapshots:{},result:null,error:null};
  await this.db.source.manager.query(`INSERT INTO ai_task_record(id,tenant_id,user_id,session_id,task_type,status,progress,input,output,rollback_snapshots) VALUES($1,$2,$3,$4,$5,'queued',0,$6::jsonb,$7::jsonb,'{}')`,[taskId,ctx.tenantId,ctx.userId,sessionId??null,`workflow:${template}`,JSON.stringify({template,parameters}),JSON.stringify({engine:{template,title:definition.title,intent:definition.intent,currentNode:null,steps,approval:null,toolResults:{},result:null,error:null}})]);
  await this.core.audit(scope,'workflow.started',template,taskId,'success',{sessionId:sessionId??null});
  try{await this.graph(scoped,taskId).invoke(initial,this.config(taskId));}catch(error){const message=error instanceof Error?error.message:'LangGraph任务启动失败';await this.db.source.manager.query("UPDATE ai_task_record SET status='failed',output=output||jsonb_build_object('engine',(output->'engine')||jsonb_build_object('error',$2::text)),updated_at=now() WHERE id=$1",[taskId,message]);await this.core.audit(scope,'workflow.failed',template,taskId,'failure',{message});throw error;}
  return this.detail(scoped,taskId);
 }
 async resumeAfterApproval(ctx:ToolContext,result:WriteApprovalDecisionResult){
  const row=await this.core.find('tasks',this.core.scopes.forUser(ctx.userId),result.taskId);if(!row.task_type.startsWith('workflow:'))return null;
  const resume:ResumeDecision={decision:result.status==='rejected'?'rejected':'approved',status:result.status,approvalId:result.approvalId,...(result.result===undefined?{}:{result:result.result})};
  try{await this.graph(ctx,result.taskId).invoke(new Command({resume}),this.config(result.taskId));}catch(error){const message=error instanceof Error?error.message:'任务恢复失败';await this.db.source.manager.query("UPDATE ai_task_record SET status='failed',output=output||jsonb_build_object('engine',(output->'engine')||jsonb_build_object('error',$2::text)),updated_at=now() WHERE id=$1",[result.taskId,message]);throw error;}finally{await this.syncMessage(ctx,result.taskId).catch(()=>{});}
  return this.detail(ctx,result.taskId);
 }
 async list(ctx:ToolContext,query:AgentTaskListDto){
  const values:unknown[]=[ctx.tenantId,ctx.userId],where=["task_type LIKE 'workflow:%'"];if(query.status){values.push(query.status);where.push(`status=$${values.length}`);}if(query.template){values.push(`workflow:${query.template}`);where.push(`task_type=$${values.length}`);}const clause=where.join(' AND '),total=(await this.db.source.manager.query(`SELECT count(*)::int total FROM ai_task_record WHERE tenant_id=$1 AND user_id=$2 AND ${clause}`,values))[0].total;values.push(query.limit,query.page*query.limit);const rows=await this.db.source.manager.query(`SELECT * FROM ai_task_record WHERE tenant_id=$1 AND user_id=$2 AND ${clause} ORDER BY updated_at DESC,id DESC LIMIT $${values.length-1} OFFSET $${values.length}`,values);return{items:rows.map((row:Record<string,unknown>)=>this.map(row,false)),total,page:query.page,limit:query.limit};
 }
 async detail(ctx:ToolContext,id:string):Promise<AgentTaskDetail>{const rows=await this.db.source.manager.query("SELECT * FROM ai_task_record WHERE id=$1 AND tenant_id=$2 AND user_id=$3 AND task_type LIKE 'workflow:%'",[id,ctx.tenantId,ctx.userId]);if(!rows[0])throw new HttpException({code:'TASK_NOT_FOUND',message:'任务不存在或无权访问'},404);return this.map(rows[0],true) as AgentTaskDetail;}
 private map(row:Record<string,unknown>,detail:boolean):AgentTaskSummary|AgentTaskDetail{
  const output=(row.output??{}) as Record<string,unknown>,engine=(output.engine??{}) as Record<string,unknown>,input=(row.input??{}) as Record<string,unknown>,template=String(row.task_type).replace(/^workflow:/,'') as AgentTaskTemplate,title=String(engine.title??this.templates.get(template).title),base:AgentTaskSummary={taskId:String(row.id),sessionId:row.session_id?String(row.session_id):null,template,title,intent:(engine.intent??'MUTATE_DATA') as AgentTaskSummary['intent'],status:String(row.status) as AgentTaskStatus,progress:Number(row.progress),currentStep:engine.currentNode?String(engine.currentNode):null,approval:(engine.approval??null) as AgentTaskApproval,steps:Array.isArray(engine.steps)?engine.steps as AgentTaskSummary['steps']:[],result:(engine.result??output.result??null) as Record<string,unknown>|null,error:engine.error?String(engine.error):null,createdAt:new Date(row.created_at as string|Date).toISOString(),updatedAt:new Date(row.updated_at as string|Date).toISOString()};
  return detail?{...base,input:(input.parameters??{}) as Record<string,unknown>,toolResults:(engine.toolResults??{}) as Record<string,unknown>,snapshots:(row.rollback_snapshots??{}) as Record<string,unknown>}:base;
 }
 async syncMessage(ctx:ToolContext,taskId:string){const task=await this.detail(ctx,taskId);await this.db.source.manager.query("UPDATE ai_chat_messages SET content=jsonb_build_object('taskId',$1::text,'task',$2::jsonb) WHERE type='task' AND source='tool' AND content->>'taskId'=$1",[taskId,JSON.stringify(task)]);return task;}
 parseCommand(command:string){const match=command.trim().match(/^\/task\s+(company-batch-update|supplier-onboarding|user-permission-adjustment)\s+([\s\S]+)$/);if(!match)throw new BadRequestException({code:'INVALID_TASK_COMMAND',message:'格式：/task 模板名称 {JSON参数}'});let parameters:unknown;try{parameters=JSON.parse(match[2]);}catch{throw new BadRequestException({code:'INVALID_TASK_COMMAND',message:'任务参数必须是有效JSON'});}if(!parameters||typeof parameters!=='object'||Array.isArray(parameters))throw new BadRequestException({code:'INVALID_TASK_COMMAND',message:'任务参数必须是JSON对象'});return{template:match[1] as AgentTaskTemplate,parameters:parameters as Record<string,unknown>};}
}
