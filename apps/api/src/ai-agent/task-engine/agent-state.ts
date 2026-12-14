import { Annotation } from '@langchain/langgraph';
import type { AgentTaskApproval, AgentTaskStep, AgentTaskTemplate, ToolIntent } from '@internship/ai-contracts';

export type AgentUserState={userId:string;tenantId:string;ip:string};
export const AgentStateAnnotation=Annotation.Root({
 taskId:Annotation<string>,
 sessionId:Annotation<string|null>,
 template:Annotation<AgentTaskTemplate>,
 user:Annotation<AgentUserState>,
 intent:Annotation<ToolIntent>,
 input:Annotation<Record<string,unknown>>,
 writeTool:Annotation<string>,
 writeParameters:Annotation<Record<string,unknown>>,
 requiredApprovals:Annotation<number>,
 completedApprovalLevel:Annotation<number>,
 approval:Annotation<AgentTaskApproval>,
 approvalStatus:Annotation<string>,
 currentNode:Annotation<string|null>,
 progress:Annotation<number>,
 steps:Annotation<AgentTaskStep[]>,
 toolResults:Annotation<Record<string,unknown>>,
 snapshots:Annotation<Record<string,unknown>>,
 result:Annotation<Record<string,unknown>|null>,
 error:Annotation<string|null>,
});
export type AgentState=typeof AgentStateAnnotation.State;
