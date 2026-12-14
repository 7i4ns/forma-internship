import { HttpException, Inject, Injectable } from '@nestjs/common';
import { interrupt } from '@langchain/langgraph';
import type { AgentTaskApproval, AgentTaskStatus, AgentTaskStep, ToolContext, ToolResult, WriteApprovalStatus } from '@internship/ai-contracts';
import { AiCoreService } from '../application/core.service';
import { AiDatabase } from '../infrastructure/ai-database';
import { ToolPolicyService } from '../tools/tool-policy.service';
import { ToolRegistryService } from '../tools/tool-registry.service';
import { WriteToolRegistryService } from '../write-tools/write-tool-registry.service';
import type { AgentState } from './agent-state';
import { TaskTemplateService } from './task-template.service';

type ResumeDecision={decision:'approved'|'rejected';status:WriteApprovalStatus;approvalId:string;result?:unknown};
const errorMessage=(error:unknown)=>{if(error instanceof HttpException){const body=error.getResponse();if(body&&typeof body==='object'&&'message'in body)return String(body.message);}return error instanceof Error?error.message:'任务节点执行失败';};

@Injectable()
export class TaskNodesService {
 constructor(@Inject(AiDatabase)private readonly db:AiDatabase,@Inject(AiCoreService)private readonly core:AiCoreService,@Inject(ToolPolicyService)private readonly policy:ToolPolicyService,@Inject(ToolRegistryService)private readonly tools:ToolRegistryService,@Inject(WriteToolRegistryService)private readonly writes:WriteToolRegistryService,@Inject(TaskTemplateService)private readonly templates:TaskTemplateService){}
 private context(state:AgentState):ToolContext{return this.policy.scopedContext(this.policy.context(state.user.userId,state.user.ip));}
 private step(state:AgentState,id:string,status:AgentTaskStep['status'],message?:string){const now=new Date().toISOString();return state.steps.map(step=>step.id===id?{...step,status,message,...(status==='running'?{startedAt:step.startedAt??now}:{}),...(['success','failed'].includes(status)?{finishedAt:now}:{})}:step);}
 private progress(steps:AgentTaskStep[]){return Math.round(steps.filter(step=>step.status==='success').length/steps.length*100);}
 private async persist(state:AgentState,patch:{steps?:AgentTaskStep[];currentNode?:string|null;status?:AgentTaskStatus;approval?:AgentTaskApproval;toolResults?:Record<string,unknown>;result?:Record<string,unknown>|null;error?:string|null;progress?:number}){
  const steps=patch.steps??state.steps,progress=patch.progress??this.progress(steps),engine={template:state.template,title:this.templates.get(state.template).title,intent:state.intent,currentNode:patch.currentNode===undefined?state.currentNode:patch.currentNode,steps,approval:patch.approval===undefined?state.approval:patch.approval,toolResults:patch.toolResults??state.toolResults,result:patch.result===undefined?state.result:patch.result,error:patch.error===undefined?state.error:patch.error};
  await this.db.source.manager.query("UPDATE ai_task_record SET status=coalesce($2,status),progress=$3,output=output||jsonb_build_object('engine',$4::jsonb),updated_at=now() WHERE id=$1",[state.taskId,patch.status??null,progress,JSON.stringify(engine)]);
 }
 private requirePermissions(state:AgentState){const ctx=this.context(state);for(const permission of this.templates.get(state.template).permissions)this.policy.require(ctx,permission);return ctx;}
 private async guarded(state:AgentState,id:string,run:()=>Promise<Partial<AgentState>>){const running=this.step(state,id,'running');await this.persist(state,{steps:running,currentNode:id,status:'running'});try{const patch=await run(),steps=this.step({...state,...patch,steps:running} as AgentState,id,'success');await this.persist({...state,...patch,steps} as AgentState,{steps,currentNode:id,status:'running',toolResults:patch.toolResults,result:patch.result});return{...patch,steps,progress:this.progress(steps),currentNode:id,error:null};}catch(error){const message=errorMessage(error),steps=this.step({...state,steps:running} as AgentState,id,'failed',message);await this.persist(state,{steps,currentNode:id,status:'failed',error:message});await this.core.audit(this.core.scopes.forUser(state.user.userId),'workflow.node.failed',state.template,state.taskId,'failure',{node:id,message});throw error;}}
 intent(state:AgentState){return this.guarded(state,'intent',async()=>{const definition=this.templates.get(state.template);this.templates.validate(state.template,state.input);return{intent:definition.intent,writeTool:definition.writeTool,requiredApprovals:definition.requiredApprovals};});}
 permission(state:AgentState){return this.guarded(state,'permission',async()=>{this.requirePermissions(state);return{};});}
 tool(state:AgentState){return this.guarded(state,'tool',async()=>{
  const ctx=this.requirePermissions(state),input=state.input;
  if(state.template==='supplier-onboarding')return{writeParameters:input.company as Record<string,unknown>,toolResults:{prepared:{kind:'supplier',company:input.company}}};
  if(state.template==='company-batch-update'){
   const filter=input.filter as Record<string,unknown>,query={search:'',levels:[],country:[],city:[],sortBy:'name',sortDirection:'asc',...filter,page:0,limit:100};
   const result=await this.tools.execute(ctx,{name:'companies.query',parameters:query,requestId:`task-${state.taskId}`});this.requireTool(result);const data=result.data;if(!data||data.kind!=='companies')throw new HttpException({code:'TASK_TOOL_RESULT_INVALID',message:'公司查询结果格式无效'},502);if(data.pagination.total>100)throw new HttpException({code:'TASK_SCOPE_TOO_LARGE',message:'匹配公司超过100家，请缩小筛选范围后重试'},400);if(!data.rows.length)throw new HttpException({code:'TASK_EMPTY_SELECTION',message:'没有找到符合条件的公司'},400);
   return{writeParameters:{ids:data.rows.map(row=>row.id),changes:input.changes as Record<string,unknown>},toolResults:{selection:{tool:'companies.query',count:data.rows.length,total:data.pagination.total}}};
  }
  const filter=input.filter as Record<string,unknown>,query={search:'',roles:[],sortBy:'name',sortDirection:'asc',...filter,page:0,limit:100};
  const result=await this.tools.execute(ctx,{name:'users.query',parameters:query,requestId:`task-${state.taskId}`});this.requireTool(result);const data=result.data;if(!data||data.kind!=='users')throw new HttpException({code:'TASK_TOOL_RESULT_INVALID',message:'用户查询结果格式无效'},502);const rows=data.rows.filter(row=>row.id!==state.user.userId);if(data.pagination.total>100)throw new HttpException({code:'TASK_SCOPE_TOO_LARGE',message:'匹配用户超过100位，请缩小筛选范围后重试'},400);if(!rows.length)throw new HttpException({code:'TASK_EMPTY_SELECTION',message:'没有可调整的目标用户；当前账号已自动排除'},400);
  return{writeParameters:{ids:rows.map(row=>row.id),changes:{role:String(input.targetRole).trim()}},toolResults:{selection:{tool:'users.query',count:rows.length,total:data.pagination.total,excludedCurrentUser:data.rows.length-rows.length}}};
 });}
 private requireTool(result:ToolResult){if(result.code!=='OK')throw new HttpException({code:result.code,message:result.message},result.code==='TOOL_FORBIDDEN'?403:400);}
 async approval(state:AgentState,level:1|2){
  const id=`approval-${level}`,running=this.step(state,id,'running');await this.persist(state,{steps:running,currentNode:id,status:'running'});const ctx=this.requirePermissions(state);
  const request=await this.writes.requestForTask(ctx,state.taskId,state.writeTool,state.writeParameters,level,state.requiredApprovals);
  const approval:AgentTaskApproval={approvalId:request.approvalId,level,required:state.requiredApprovals,status:'pending',title:request.preview.title,expiresAt:request.expiresAt};
  const paused=this.step({...state,steps:running} as AgentState,id,'paused',`等待第 ${level}/${state.requiredApprovals} 级人工审批`);await this.persist(state,{steps:paused,currentNode:id,status:'pending_approval',approval,progress:this.progress(paused)});
  const decision=interrupt<{taskId:string;approvalId:string;level:number;required:number;preview:unknown},ResumeDecision>({taskId:state.taskId,approvalId:request.approvalId,level,required:state.requiredApprovals,preview:request.preview});
  const stopped=['rejected','expired','failed'].includes(decision.status),steps=this.step({...state,steps:paused} as AgentState,id,stopped?'failed':'success',stopped?'审批未通过':`第 ${level} 级审批已通过`),nextApproval={...approval,approvalId:decision.approvalId,status:decision.status} as AgentTaskApproval;
  await this.persist(state,{steps,currentNode:id,status:stopped?'cancelled':'running',approval:nextApproval,progress:this.progress(steps),error:stopped?'审批未通过，任务已终止':null});
  return{steps,progress:this.progress(steps),currentNode:id,approval:nextApproval,approvalStatus:decision.status,completedApprovalLevel:stopped?state.completedApprovalLevel:level,...(decision.result!==undefined?{toolResults:{...state.toolResults,writeResult:decision.result}}:{})};
 }
 snapshot(state:AgentState){return this.guarded(state,'snapshot',async()=>{this.requirePermissions(state);const row=await this.core.find('tasks',this.core.scopes.forUser(state.user.userId),state.taskId);return{snapshots:row.rollback_snapshots??{}};});}
 result(state:AgentState){return this.guarded(state,'result',async()=>{
  const ctx=this.requirePermissions(state);const row=await this.core.find('tasks',this.core.scopes.forUser(state.user.userId),state.taskId),output=row.output as Record<string,unknown>;let result:Record<string,unknown>;
  if(state.template==='supplier-onboarding'){
   const dashboard=await this.tools.execute(ctx,{name:'dashboard.metrics',parameters:{filter:{}},requestId:`task-report-${state.taskId}`});this.requireTool(dashboard);result={kind:'supplier-onboarding-report',title:'供应商准入报告',created:output.result??state.toolResults.writeResult,dashboard:dashboard.data,generatedAt:new Date().toISOString()};
  }else if(state.template==='company-batch-update')result={kind:'company-batch-update-report',title:'批量公司信息更新统计',selection:state.toolResults.selection,write:output.result??state.toolResults.writeResult,generatedAt:new Date().toISOString()};
  else result={kind:'user-permission-audit-report',title:'用户权限变更审计报表',selection:state.toolResults.selection,write:output.result??state.toolResults.writeResult,approvalLevels:state.requiredApprovals,generatedAt:new Date().toISOString()};
  return{result};
 }).then(async patch=>{const stateWith={...state,...patch} as AgentState;await this.persist(stateWith,{steps:patch.steps,currentNode:null,status:'completed',progress:100,result:patch.result??null});await this.core.audit(this.core.scopes.forUser(state.user.userId),'workflow.completed',state.template,state.taskId,'success',{result:patch.result});return{...patch,currentNode:null,progress:100};});}
}
