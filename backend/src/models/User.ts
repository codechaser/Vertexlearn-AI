import mongoose,{Schema} from 'mongoose';
export type Role='STUDENT'|'INSTRUCTOR'|'ADMIN';
export interface IUser{name:string;email:string;password:string;role:Role;avatar?:string;active:boolean;lastSeenAt?:Date;createdAt?:Date;updatedAt?:Date;refreshTokenHash?:string}
const schema=new Schema<IUser>({name:{type:String,required:true,trim:true,maxlength:80},email:{type:String,required:true,unique:true,lowercase:true,trim:true},password:{type:String,required:true,select:false},role:{type:String,enum:['STUDENT','INSTRUCTOR','ADMIN'],default:'STUDENT'},avatar:String,active:{type:Boolean,default:true},lastSeenAt:Date,refreshTokenHash:{type:String,select:false}},{timestamps:true});schema.index({role:1,createdAt:-1});export const User=mongoose.model<IUser>('User',schema);
