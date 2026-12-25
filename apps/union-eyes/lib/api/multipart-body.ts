/** The request's form fields, or null when the body is not a readable form (a JSON body, a truncated upload): a mistake of the caller, not a fault here. */
export async function readFormBody(request: Request): Promise<FormData | null> {
  return request.formData().catch(() => null);
}

export const FORM_BODY_REQUIRED = 'Send the file as a multipart/form-data body';
