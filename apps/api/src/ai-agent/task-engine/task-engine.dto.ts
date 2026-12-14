import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsObject, IsString, IsUUID, Length, Max, Min, ValidateIf } from 'class-validator';
import type { AgentTaskTemplate } from '@internship/ai-contracts';

const optional=()=>ValidateIf((_o:unknown,value:unknown)=>value!==undefined);
export class StartAgentTaskDto {
 @ApiProperty({type:String,enum:['company-batch-update','supplier-onboarding','user-permission-adjustment']}) @IsIn(['company-batch-update','supplier-onboarding','user-permission-adjustment']) template!:AgentTaskTemplate;
 @ApiProperty({type:'object',additionalProperties:true}) @IsObject() parameters!:Record<string,unknown>;
 @ApiPropertyOptional({type:String,format:'uuid'}) @optional() @IsUUID('4') sessionId?:string;
 @ApiPropertyOptional({type:String,format:'uuid'}) @optional() @IsUUID('4') requestId?:string;
}
export class AgentTaskListDto {
 @ApiPropertyOptional({type:String,enum:['queued','running','pending_approval','completed','failed','cancelled']}) @optional() @IsIn(['queued','running','pending_approval','completed','failed','cancelled']) status?:string;
 @ApiPropertyOptional({type:String,enum:['company-batch-update','supplier-onboarding','user-permission-adjustment']}) @optional() @IsIn(['company-batch-update','supplier-onboarding','user-permission-adjustment']) template?:AgentTaskTemplate;
 @ApiPropertyOptional({type:Number,default:0}) @optional() @Transform(({value})=>typeof value==='string'?Number(value):value) @IsInt() @Min(0) @Max(1000000) page=0;
 @ApiPropertyOptional({type:Number,default:20}) @optional() @Transform(({value})=>typeof value==='string'?Number(value):value) @IsInt() @Min(1) @Max(100) limit=20;
}
export class AgentTaskCommandDto {
 @ApiProperty({type:String,maxLength:8000,example:'/task supplier-onboarding {"company":{"name":"示例供应商","level":"1","country":"中国"}}'}) @IsString() @Length(1,8000) command!:string;
 @ApiProperty({type:String,format:'uuid'}) @IsUUID('4') sessionId!:string;
 @ApiProperty({type:String,format:'uuid'}) @IsUUID('4') requestId!:string;
}
