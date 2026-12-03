import mongoose from 'mongoose';
import { DocumentChunk, DocumentSource } from '../models/AI';
import { Course } from '../models/Course';
import { env } from '../config/env';
import { embedTexts, GEMINI_EMBEDDING_SPACE } from './aiProviders';
import { HttpError } from '../utils/http';

export function splitText(value: string) {
  const clean = value.replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  const pieces: string[] = []; const step = Math.max(1, env.AI_CHUNK_SIZE - env.AI_CHUNK_OVERLAP);
  for (let start = 0; start < clean.length; start += step) { const part = clean.slice(start, start + env.AI_CHUNK_SIZE).trim(); if (part) pieces.push(part); if (start + env.AI_CHUNK_SIZE >= clean.length) break; }
  return pieces;
}
export async function indexMaterial(input: {courseId:string;moduleId?:string;lectureId?:string;resourceId?:string;sourceKey:string;sourceTitle:string;text:string}) {
  const text = input.text.replace(/\0/g,'').trim(); if (text.length < 50) throw new HttpError(422, 'This material does not contain enough readable text to index.');if(text.length>300_000)throw new HttpError(413,'This material is too large to index in one request (300,000 characters maximum).');
  const source = await DocumentSource.findOneAndUpdate({courseId:input.courseId,sourceKey:input.sourceKey},{...input,status:'processing',error:undefined},{upsert:true,new:true,setDefaultsOnInsert:true});
  try {
    const pieces = splitText(text); if (!pieces.length) throw new Error('No text chunks were produced');
    if(pieces.length>300)throw new HttpError(413,'This material produces too many chunks to index in one request.');const prepared = [];
    for (let i=0;i<pieces.length;i+=64){const batch=pieces.slice(i,i+64),vectors=await embedTexts(batch);prepared.push(...batch.map((text,j)=>({text,embedding:vectors[j]})))}
    await DocumentChunk.deleteMany({courseId:input.courseId,sourceKey:input.sourceKey});
    await DocumentChunk.insertMany(prepared.map((p,chunkIndex)=>({courseId:input.courseId,moduleId:input.moduleId,lectureId:input.lectureId,resourceId:input.resourceId,sourceTitle:input.sourceTitle,sourceKey:input.sourceKey,chunkText:p.text,embedding:p.embedding,embeddingSpace:GEMINI_EMBEDDING_SPACE,chunkIndex,status:'completed'})));
    if(input.lectureId){const course=await Course.findOne({'modules.lectures._id':input.lectureId});const moduleDoc:any=course?.modules.find((m:any)=>m.lectures.id(input.lectureId));const lecture:any=moduleDoc?.lectures.id(input.lectureId);if(lecture?.aiSummary){lecture.aiSummary=null;await course!.save()}}
    source.status='completed'; source.error=undefined; await source.save(); return source;
  } catch (error) { source.status='failed';source.error=error instanceof Error?error.message.slice(0,500):'Indexing failed';await source.save();throw error; }
}

export type RetrievedChunk={courseId:mongoose.Types.ObjectId;moduleId?:mongoose.Types.ObjectId;lectureId?:mongoose.Types.ObjectId;resourceId?:mongoose.Types.ObjectId;sourceTitle:string;chunkText:string;page?:number;timestampSeconds?:number;score:number};
export async function retrieveCourseChunks(courseId:string,queryEmbedding:number[],limit=6):Promise<RetrievedChunk[]> {
  try {
    const rows=await DocumentChunk.aggregate([{ $vectorSearch:{index:env.AI_VECTOR_INDEX,path:'embedding',queryVector:queryEmbedding,numCandidates:Math.max(60,limit*12),limit,filter:{courseId:new mongoose.Types.ObjectId(courseId),status:'completed',embeddingSpace:GEMINI_EMBEDDING_SPACE}}},{ $project:{courseId:1,moduleId:1,lectureId:1,resourceId:1,sourceTitle:1,chunkText:1,page:1,timestampSeconds:1,score:{$meta:'vectorSearchScore'}}}]);
    if(rows.length)return rows;
  } catch { /* Atlas vector index is optional for local development. */ }
  // Small, bounded development fallback: at most 400 completed chunks for this course.
  const rows=await DocumentChunk.find({courseId,status:'completed',embeddingSpace:GEMINI_EMBEDDING_SPACE}).select('courseId moduleId lectureId resourceId sourceTitle chunkText page timestampSeconds embedding').limit(400).lean();
  return rows.map((row:any)=>({...row,score:cosine(queryEmbedding,row.embedding||[])})).filter(x=>x.score>0.12).sort((a,b)=>b.score-a.score).slice(0,limit);
}
function cosine(a:number[],b:number[]){if(!a.length||a.length!==b.length)return 0;let dot=0,aa=0,bb=0;for(let i=0;i<a.length;i++){dot+=a[i]*b[i];aa+=a[i]*a[i];bb+=b[i]*b[i]}return aa&&bb?dot/Math.sqrt(aa*bb):0}
export async function lectureMaterial(lectureId:string){const course=await Course.findOne({'modules.lectures._id':lectureId});if(!course)throw new HttpError(404,'Lecture not found');const mod:any=course.modules.find((m:any)=>m.lectures.id(lectureId));const lecture:any=mod?.lectures.id(lectureId);if(!lecture)throw new HttpError(404,'Lecture not found');const chunks=await DocumentChunk.find({courseId:course._id,lectureId,status:'completed'}).select('chunkText sourceTitle').limit(20).lean();return{course,mod,lecture,text:[lecture.description||'',...chunks.map((x:any)=>x.chunkText)].filter(Boolean).join('\n\n').slice(0,24000)}}
