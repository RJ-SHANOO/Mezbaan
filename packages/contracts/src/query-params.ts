import { z } from "zod";

/** A query-string boolean, correctly parsed — `z.coerce.boolean()` is a real
 * trap here: it coerces through JS's own `Boolean(string)`, so the literal
 * string `"false"` (any non-empty string) comes out `true`. A caller that
 * explicitly passes `?flag=false` to ask for the false case silently gets
 * the opposite of what they asked for. Only `"true"`/`"false"` parse; any
 * other string is a validation error rather than silently becoming `true`. */
export const BooleanQueryParamSchema = z.enum(["true", "false"]).transform((value) => value === "true");
