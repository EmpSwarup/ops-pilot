import { z } from "zod";

const envSchema = z.object({
  NEXT_PUBLIC_API_URL: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value && value.length > 0 ? value : "http://localhost:8000"))
    .pipe(z.string().url("NEXT_PUBLIC_API_URL must be a valid URL"))
    .transform((url) => url.replace(/\/+$/, "")),
});

export const env = envSchema.parse({
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
});
