/** Component markup is an authoring detail; search snippets contain readable text. */
export function searchableText(content: string): string {
  if (
    /^\s*<(?:HelpClip|HelpWalkthrough|Screenshot|WallButtonStates|InstallLinks|SwipeDiagram)\b[\s\S]*\/\s*>\s*$/.test(
      content,
    )
  ) {
    return '';
  }
  return content.replace(/<\/?(?:Step|UiLabel)\b[^>]*>/g, '').trim();
}
