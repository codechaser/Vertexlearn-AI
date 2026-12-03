import { z } from 'zod';
import { HttpError } from '../utils/http';
export function parseStructured<T>(text:string,schema:z.ZodType<T>):T{const clean=text.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');let value:unknown;try{value=JSON.parse(clean)}catch{throw new HttpError(502,'The AI provider returned invalid structured data. Please retry.')}const parsed=schema.safeParse(value);if(!parsed.success)throw new HttpError(502,'The AI provider response did not match the required format. Please retry.');return parsed.data}
