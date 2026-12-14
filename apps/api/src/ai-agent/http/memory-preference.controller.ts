import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBody, ApiCookieAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SessionGuard, type SessionRequest } from '../../user/session.guard';
import { dtoPipe } from '../../shared/validation';
import { AiScopeService } from '../application/ai-scope.service';
import { MemoryPreferenceService } from '../application/memory-preference.service';
import { CreateMemoryPreferenceDto, UpdateMemoryPreferenceDto } from './memory-preference.dto';
const uuid=()=>new ParseUUIDPipe({version:'4'});
@ApiTags('AI Memory Preferences') @ApiCookieAuth('session') @UseGuards(SessionGuard) @ApiResponse({status:401,description:'JWT无效'}) @ApiResponse({status:403,description:'只能操作本人记忆；全局模板仅管理员'})
@Controller('ai-agent/memories')
export class MemoryPreferenceController {
 constructor(@Inject(MemoryPreferenceService)private readonly memories:MemoryPreferenceService,@Inject(AiScopeService)private readonly scopes:AiScopeService){}
 @Get('preferences') @ApiOperation({summary:'按常用筛选、常用报表、默认参数返回本人AI偏好'}) preferences(@Req()r:SessionRequest){return this.memories.list(this.scopes.forUser(r.userId));}
 @Post('preferences') @ApiBody({type:CreateMemoryPreferenceDto}) @ApiOperation({summary:'手动新增本人AI偏好；手动优先级最高'}) create(@Req()r:SessionRequest,@Body(dtoPipe(CreateMemoryPreferenceDto))b:CreateMemoryPreferenceDto){return this.memories.create(this.scopes.forUser(r.userId),b);}
 @Patch('preferences/:id') @ApiBody({type:UpdateMemoryPreferenceDto}) @ApiOperation({summary:'编辑本人AI偏好并提升为手动优先级'}) update(@Req()r:SessionRequest,@Param('id',uuid())id:string,@Body(dtoPipe(UpdateMemoryPreferenceDto))b:UpdateMemoryPreferenceDto){return this.memories.update(this.scopes.forUser(r.userId),id,b);}
 @Delete('preferences/:id') @ApiOperation({summary:'删除本人单项AI偏好'}) remove(@Req()r:SessionRequest,@Param('id',uuid())id:string){return this.memories.remove(this.scopes.forUser(r.userId),id);}
 @Delete('preferences') @ApiOperation({summary:'一键清空本人全部AI记忆'}) clear(@Req()r:SessionRequest){return this.memories.clear(this.scopes.forUser(r.userId));}
 @Get('defaults') @ApiOperation({summary:'管理员查看本租户全局默认记忆模板'}) defaults(@Req()r:SessionRequest){return this.memories.listGlobal(this.scopes.forUser(r.userId));}
 @Post('defaults') @ApiBody({type:CreateMemoryPreferenceDto}) @ApiOperation({summary:'管理员创建本租户全局默认记忆模板'}) createDefault(@Req()r:SessionRequest,@Body(dtoPipe(CreateMemoryPreferenceDto))b:CreateMemoryPreferenceDto){return this.memories.create(this.scopes.forUser(r.userId),b,true);}
 @Patch('defaults/:id') @ApiBody({type:UpdateMemoryPreferenceDto}) @ApiOperation({summary:'管理员更新本租户全局默认记忆模板'}) updateDefault(@Req()r:SessionRequest,@Param('id',uuid())id:string,@Body(dtoPipe(UpdateMemoryPreferenceDto))b:UpdateMemoryPreferenceDto){return this.memories.update(this.scopes.forUser(r.userId),id,b,true);}
 @Delete('defaults/:id') @ApiOperation({summary:'管理员删除本租户全局默认记忆模板'}) removeDefault(@Req()r:SessionRequest,@Param('id',uuid())id:string){return this.memories.remove(this.scopes.forUser(r.userId),id,true);}
 @Post('extract/:sessionId') @HttpCode(202) @ApiOperation({summary:'异步触发本人会话记忆提取；通常由会话链路自动调用'}) extract(@Req()r:SessionRequest,@Param('sessionId',uuid())id:string){void this.memories.extractFromSession(r.userId,id).catch(()=>{});return {accepted:true};}
}
