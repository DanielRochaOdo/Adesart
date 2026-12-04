export const renderTemplate = (body: string, values: Record<string, string>) => {
  let rendered = body;
  for (const [key, value] of Object.entries(values)) rendered = rendered.split(`{{${key}}}`).join(value);
  return rendered;
};
