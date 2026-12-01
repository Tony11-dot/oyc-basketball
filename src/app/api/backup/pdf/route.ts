import { handleBackupPdf } from "@/lib/backupPdfRoute";

// The nightly backup job reads each signed PDF through here (docs/backups.md),
// because private blobs cannot be opened by their link. Only the BACKUP_TOKEN
// passes; with none set the route does not exist (404).
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = (request: Request) => handleBackupPdf(request);
