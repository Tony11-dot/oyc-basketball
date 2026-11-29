// Where JSON data and filled registration PDFs live when there is no Redis/Blob
// (local dev). Vercel's filesystem is read-only except /tmp, which is wiped
// between instances — production must use Redis + Blob (see DEPLOYMENT.md).
import "server-only";
import path from "path";

export const DATA_DIR = process.env.VERCEL ? "/tmp/oyc-data" : path.join(process.cwd(), "data");
