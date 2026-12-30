// GET and HEAD use weak comparison. All generated tags are quoted base64url
// or versioned hexadecimal digests and cannot contain a comma.
export function matchesETag(request: Request, tag: string) {
  const validator = request.headers.get("if-none-match")?.trim();
  if (!validator) return false;
  const value = tag.replace(/^W\//, "");
  return validator === "*" || validator.split(",").some((item) =>
    item.trim().replace(/^W\//, "") === value,
  );
}
