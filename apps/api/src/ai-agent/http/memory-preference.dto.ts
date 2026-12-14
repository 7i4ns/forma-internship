import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsIn, IsObject, IsString, Length, Matches, ValidateIf } from 'class-validator';
import type { AiMemoryType } from '../domain/ai-user-memory.entity';
const optional=()=>ValidateIf((_o,value)=>value!==undefined);
export class CreateMemoryPreferenceDto {
 @ApiProperty({type:String,enum:['common_filter','report_template','default_parameter']}) @IsIn(['common_filter','report_template','default_parameter']) memoryType!:AiMemoryType;
 @ApiPropertyOptional({type:String,maxLength:100,description:'留空时由服务端按内容生成稳定去重键'}) @optional() @IsString() @Length(1,100) @Matches(/^[^\x00-\x1f\x7f]+$/) memoryKey?:string;
 @ApiProperty({type:'object',additionalProperties:true,example:{label:'默认国家：中国',target:'company.country',value:['China']}}) @IsObject() content!:Record<string,unknown>;
}
export class UpdateMemoryPreferenceDto extends PartialType(CreateMemoryPreferenceDto) {}
