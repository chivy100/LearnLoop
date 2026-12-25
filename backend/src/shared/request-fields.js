/** Field types shared by the request schemas. Every field is optional here: services report what is missing. */
import { z } from 'zod';

export const text = z.string().nullish();
export const flag = z.boolean().nullish();
export const number = z.number().nullish();
export const id = z.union([z.string(), z.number()]).nullish();
/** Accepted field whose value the service checks itself, to keep its specific error code. */
export const any = z.unknown().optional();
