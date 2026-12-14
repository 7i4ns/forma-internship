import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBody, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SessionGuard, type SessionRequest } from '../../user/session.guard';
import { dtoPipe } from '../../shared/validation';
import { ChatService } from '../application/chat.service';
import { TaskEngineService } from '../task-engine/task-engine.service';
import { AgentTaskCommandDto, AgentTaskListDto, StartAgentTaskDto } from '../task-engine/task-engine.dto';

@ApiTags('AI Multi-step Tasks') @ApiCookieAuth('session') @UseGuards(SessionGuard) @Controller('ai-agent/tasks')
export class TaskEngineController {
 constructor(@Inject(TaskEngineService)private readonly engine:TaskEngineService,@Inject(ChatService)private readonly chat:ChatService){}
 private context(request:SessionRequest){return this.engine.policy.context(request.userId,request.ip);}
 @Get('templates') @ApiOperation({summary:'列出可用的供应链多步骤任务模板与审批级别'}) templates(){return this.engine.templates.list();}
 @Get() @ApiOperation({summary:'分页查询本人多步骤任务及节点进度'}) list(@Req()request:SessionRequest,@Query(dtoPipe(AgentTaskListDto))query:AgentTaskListDto){return this.engine.list(this.context(request),query);}
 @Get(':id') @ApiOperation({summary:'读取任务节点、工具结果、审批与快照详情'}) detail(@Req()request:SessionRequest,@Param('id',new ParseUUIDPipe({version:'4'}))id:string){return this.engine.detail(this.context(request),id);}
 @Post() @HttpCode(200) @ApiBody({type:StartAgentTaskDto}) @ApiOperation({summary:'通过统一LangGraph入口启动多步骤任务'}) start(@Req()request:SessionRequest,@Body(dtoPipe(StartAgentTaskDto))body:StartAgentTaskDto){return this.engine.start(this.context(request),body.template,body.parameters,body.sessionId);}
 @Post('command') @HttpCode(200) @ApiBody({type:AgentTaskCommandDto}) @ApiOperation({summary:'在聊天中使用 /task 指令启动任务并嵌入进度卡'}) async command(@Req()request:SessionRequest,@Body(dtoPipe(AgentTaskCommandDto))body:AgentTaskCommandDto){if(await this.chat.requestExists(request.userId,body.sessionId,body.requestId))return this.chat.get(request.userId,body.sessionId);const parsed=this.engine.parseCommand(body.command),task=await this.engine.start(this.context(request),parsed.template,parsed.parameters,body.sessionId);return this.chat.appendAgentTask(request.userId,body.sessionId,body.requestId,body.command,task);}
}
