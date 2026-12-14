import { Entity, Column, Index } from 'typeorm';
import { AiOwnedEntity } from './ai-owned.entity';
export type AiMemoryType='common_filter'|'report_template'|'default_parameter';
export type AiMemorySource='automatic'|'manual'|'admin_default';
@Entity('ai_user_memory') @Index(['tenant_id','user_id','memory_key'],{unique:true})
export class AiUserMemoryEntity extends AiOwnedEntity {
 @Column('uuid',{nullable:true}) session_id!:string|null;
 @Column('varchar',{length:100}) memory_key!:string;
 @Column('varchar',{length:32,default:'default_parameter'}) memory_type!:AiMemoryType;
 @Column('varchar',{length:24,default:'manual'}) source!:AiMemorySource;
 @Column('smallint',{default:100}) priority!:number;
 @Column('integer',{default:1}) frequency!:number;
 @Column('timestamptz',{default:()=> 'CURRENT_TIMESTAMP'}) last_used_at!:Date;
 @Column('timestamptz',{nullable:true}) expires_at!:Date|null;
 @Column('boolean',{default:false}) is_global!:boolean;
 @Column('jsonb') content!:Record<string,unknown>;
}
