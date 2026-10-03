import { z } from 'zod';

export const fieldSchema = z.object({
  fieldKey: z.string().min(1).max(80), label: z.string().min(1).max(160),
  fieldType: z.enum(['text', 'number', 'date', 'boolean', 'select', 'list', 'table']).default('text'),
  value: z.any().optional(), confidence: z.number().min(0).max(1).optional(), sources: z.array(z.object({ documentId: z.string(), page: z.number().int().positive() })).default([]),
});

export const proposalSchema = z.object({ caseId: z.string(), kind: z.literal('field_patch'), payload: z.record(z.any()) });
