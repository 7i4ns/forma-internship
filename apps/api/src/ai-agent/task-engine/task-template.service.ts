import { BadRequestException, Injectable } from '@nestjs/common';
import type { AgentTaskStep, AgentTaskTemplate, ToolIntent } from '@internship/ai-contracts';

export type TaskTemplateDefinition={id:AgentTaskTemplate;title:string;intent:ToolIntent;permissions:string[];writeTool:string;requiredApprovals:1|2};
const definitions:Record<AgentTaskTemplate,TaskTemplateDefinition>={
 'company-batch-update':{id:'company-batch-update',title:'批量公司信息核查更新',intent:'MUTATE_DATA',permissions:['companies:read','companies:write'],writeTool:'companies.batch-update',requiredApprovals:1},
 'supplier-onboarding':{id:'supplier-onboarding',title:'新供应商准入全流程',intent:'MUTATE_DATA',permissions:['companies:write','dashboard:read'],writeTool:'companies.create',requiredApprovals:1},
 'user-permission-adjustment':{id:'user-permission-adjustment',title:'批量用户账号权限调整',intent:'MUTATE_DATA',permissions:['users:read:tenant','users:write'],writeTool:'users.batch-update',requiredApprovals:2},
};
@Injectable()
export class TaskTemplateService {
 list(){return{items:Object.values(definitions)};}
 get(id:AgentTaskTemplate){const value=definitions[id];if(!value)throw new BadRequestException({code:'TASK_TEMPLATE_NOT_FOUND',message:'任务模板不存在'});return value;}
 validate(id:AgentTaskTemplate,input:Record<string,unknown>){
  const keys=Object.keys(input);if(Buffer.byteLength(JSON.stringify(input))>32768)throw new BadRequestException({code:'TASK_INPUT_TOO_LARGE',message:'任务参数不能超过32KB'});
  if(id==='company-batch-update'&&(!input.filter||typeof input.filter!=='object'||Array.isArray(input.filter)||!input.changes||typeof input.changes!=='object'||Array.isArray(input.changes)||keys.some(key=>!['filter','changes'].includes(key))))throw new BadRequestException({code:'INVALID_TASK_INPUT',message:'公司批量任务需要 filter 和 changes 对象'});
  if(id==='supplier-onboarding'&&(!input.company||typeof input.company!=='object'||Array.isArray(input.company)||keys.some(key=>key!=='company')))throw new BadRequestException({code:'INVALID_TASK_INPUT',message:'供应商准入任务需要 company 对象'});
  if(id==='user-permission-adjustment'&&(!input.filter||typeof input.filter!=='object'||Array.isArray(input.filter)||typeof input.targetRole!=='string'||!input.targetRole.trim()||input.targetRole.length>80||keys.some(key=>!['filter','targetRole'].includes(key))))throw new BadRequestException({code:'INVALID_TASK_INPUT',message:'用户权限任务需要 filter 对象和 targetRole'});
  return input;
 }
 steps(definition:TaskTemplateDefinition):AgentTaskStep[]{
  const base:AgentTaskStep[]=[
   {id:'intent',type:'intent',label:'识别任务意图',status:'pending'},
   {id:'permission',type:'permission',label:'校验任务与数据权限',status:'pending'},
   {id:'tool',type:'tool',label:definition.id==='supplier-onboarding'?'准备供应商数据':'筛选并校验目标数据',status:'pending'},
   {id:'approval-1',type:'approval',label:'一级人工审批',status:'pending'},
  ];
  if(definition.requiredApprovals===2)base.push({id:'approval-2',type:'approval',label:'二级人工审批',status:'pending'});
  base.push({id:'snapshot',type:'snapshot',label:'确认执行前快照',status:'pending'},{id:'result',type:'result',label:'生成任务结果报表',status:'pending'});return base;
 }
}
