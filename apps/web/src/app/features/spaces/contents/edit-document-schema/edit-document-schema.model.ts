/** A field to bring into view and focus: `id` is the block that holds it. A new object asks again for the same field. */
export interface SchemaFieldFocus {
  id: string;
  field: string;
}

export interface SchemaSelectChange {
  contentId: string;
  fieldName: string;
  schemaName: string;
}
