export function resolveLearningFile(storagePath, { bucket = "", supabaseUrl = "" } = {}) {
  const reference = String(storagePath || "").trim();
  if (!reference) return { error: "No file is attached to this learning reference.", status: 404 };
  let objectPath = reference;
  let bucketName = String(bucket || "").trim();
  if (/^https?:\/\//i.test(reference)) {
    try {
      const url = new URL(reference);
      if (!supabaseUrl || url.origin !== new URL(supabaseUrl).origin) throw new Error("Untrusted storage host");
      const match = url.pathname.match(/^\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/(.+)$/);
      if (!match) throw new Error("Not a storage reference");
      bucketName = decodeURIComponent(match[1]);
      objectPath = decodeURIComponent(match[2]);
    } catch {
      return { error: "This reference does not identify an authorised learning storage file. Contact your administrator.", status: 409 };
    }
  }
  if (!bucketName) return { error: "Learning file storage is not configured. Contact your administrator; no public download URL has been assumed.", status: 503 };
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(bucketName) || objectPath.startsWith("/") || /[\\\x00-\x1f\x7f?#]/.test(objectPath)
    || objectPath.split("/").some((part) => !part || part === "." || part === "..") || /^[a-z]+:/i.test(objectPath)) {
    return { error: "The learning file reference is invalid. Contact your administrator.", status: 409 };
  }
  return { bucket: bucketName, path: objectPath };
}
