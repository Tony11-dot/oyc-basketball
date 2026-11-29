// The one list of file types the admin may upload (images and videos), shared by
// the Blob token route and the local-dev upload route. SVG is not allowed: an
// SVG can carry script, and a photo site has no need for one.

/** Allowed MIME type → file extension. */
export const UPLOAD_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

export const UPLOAD_TYPES = Object.keys(UPLOAD_EXTENSIONS);
