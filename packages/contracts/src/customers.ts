import { z } from "zod";
import { pageResponseSchema } from "./pagination.js";

export const CreateCustomerSchema = z.object({
  name: z.string().min(1),
  phone: z.string().min(1).optional(),
  email: z.string().email().optional(),
  notes: z.string().min(1).optional(),
});
export type CreateCustomer = z.infer<typeof CreateCustomerSchema>;

export const UpdateCustomerSchema = z.object({
  name: z.string().min(1).optional(),
  phone: z.string().min(1).nullable().optional(),
  email: z.string().email().nullable().optional(),
  notes: z.string().min(1).nullable().optional(),
  isActive: z.boolean().optional(),
});
export type UpdateCustomer = z.infer<typeof UpdateCustomerSchema>;

export const CustomerSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  notes: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Customer = z.infer<typeof CustomerSchema>;

export const ListCustomersQuerySchema = z.object({
  /** Matches against name or phone — the two fields a cashier actually has in hand at the till. */
  search: z.string().min(1).optional(),
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type ListCustomersQuery = z.infer<typeof ListCustomersQuerySchema>;

export const CustomerPageSchema = pageResponseSchema(CustomerSchema);
export type CustomerPage = z.infer<typeof CustomerPageSchema>;

export const AttachCustomerToOrderSchema = z.object({
  customerId: z.string().uuid().nullable(),
});
export type AttachCustomerToOrder = z.infer<typeof AttachCustomerToOrderSchema>;

export const ListCustomerOrdersQuerySchema = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type ListCustomerOrdersQuery = z.infer<typeof ListCustomerOrdersQuerySchema>;
