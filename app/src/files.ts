/**
 * The model, the engine and the like keep their names from one version to the next. The ending changes
 * with what is in them, so nobody gets an old model with a new app.
 */
export const at = (name: string): string => `${name}?v=${__FILES__[name] ?? ""}`;
