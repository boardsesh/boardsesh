/** Whether an older server refused the whole request over one field, such as `"logUuid" on type "ClimbVideo"`. */
export function rejectsSelection(error: unknown, selection: string): boolean {
  const response = (error as { response?: { errors?: { message?: string }[] } } | null)?.response;
  return response?.errors?.some(({ message }) => message?.includes(`Cannot query field ${selection}`)) ?? false;
}
