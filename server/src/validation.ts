import { z } from 'zod';
import { ApiError } from './errors';

export function isValidDateOnly(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const emailSchema = z.string().trim().toLowerCase().email('Enter a valid email address.').max(254);
const passwordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters.')
  .max(128, 'Password must be at most 128 characters.')
  .refine((value) => value.trim().length > 0, 'Password must not be blank.');
const nameSchema = z.string().trim().min(1, 'Name is required.').max(80, 'Name must be at most 80 characters.');
const boardNameSchema = z
  .string()
  .trim()
  .min(1, 'Board name is required.')
  .max(80, 'Board name must be at most 80 characters.');
const descriptionSchema = z.string().trim().max(500, 'Description must be at most 500 characters.');
const titleSchema = z
  .string()
  .trim()
  .min(1, 'Task title is required.')
  .max(140, 'Task title must be at most 140 characters.');
const notesSchema = z.string().trim().max(2000, 'Notes must be at most 2000 characters.');
const assigneeSchema = z.string().trim().max(80, 'Assignee must be at most 80 characters.');
const dueDateSchema = z
  .union([
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Due date must use YYYY-MM-DD.')
      .refine(isValidDateOnly, 'Due date must be a real calendar date.'),
    z.null(),
  ]);
const statusSchema = z.enum(['todo', 'doing', 'done']);
const prioritySchema = z.enum(['low', 'medium', 'high']);

export const registerSchema = z.strictObject({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
});

export const loginSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1, 'Password is required.').max(128),
});

export const boardCreateSchema = z.strictObject({
  name: boardNameSchema,
  description: descriptionSchema.optional().default(''),
});

export const boardUpdateSchema = z
  .strictObject({
    name: boardNameSchema.optional(),
    description: descriptionSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Send at least one field to update.' });

export const taskCreateSchema = z.strictObject({
  title: titleSchema,
  notes: notesSchema.optional().default(''),
  status: statusSchema.optional().default('todo'),
  priority: prioritySchema.optional().default('medium'),
  assignee: assigneeSchema.optional().default(''),
  dueDate: dueDateSchema.optional().default(null),
});

export const taskUpdateSchema = z
  .strictObject({
    title: titleSchema.optional(),
    notes: notesSchema.optional(),
    status: statusSchema.optional(),
    priority: prioritySchema.optional(),
    assignee: assigneeSchema.optional(),
    dueDate: dueDateSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Send at least one field to update.' });

const emptyToUndefined = (value: unknown) => (value === '' ? undefined : value);

export const taskQuerySchema = z.strictObject({
  status: z.preprocess(emptyToUndefined, statusSchema.optional()),
  priority: z.preprocess(emptyToUndefined, prioritySchema.optional()),
  q: z.preprocess(
    emptyToUndefined,
    z.string().trim().max(100, 'Search text must be at most 100 characters.').optional(),
  ),
  limit: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100).optional()),
  cursor: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).max(300, 'Cursor must be at most 300 characters.').optional(),
  ),
});

export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const details = result.error.issues.map((issue) => ({
      field: issue.path.map(String).join('.') || 'body',
      message: issue.message,
    }));
    throw new ApiError(422, 'validation_error', 'Request validation failed.', details);
  }
  return result.data;
}
