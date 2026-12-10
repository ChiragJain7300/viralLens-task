import { Router, type NextFunction, type Request, type Response } from "express";
import type Database from "better-sqlite3";
import multer, { MulterError } from "multer";
import { requireUser } from "../auth/middleware.js";
import type { EmbeddingProvider } from "../providers/embeddings.js";
import type { IngestTracker } from "../ingest/index.js";
import {
  deleteDocument,
  DocumentValidationError,
  extractAllowedExtension,
  getDocument,
  listDocuments,
  MAX_FILE_BYTES,
  uploadOrReplaceDocument,
} from "./service.js";

export function createDocumentsRouter(
  db: Database.Database,
  uploadDir: string,
  embeddingProvider: EmbeddingProvider,
  ingestTracker: IngestTracker,
): Router {
  const router = Router();
  router.use(requireUser(db));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_FILE_BYTES,
      files: 1,
    },
    fileFilter: (_req, file, cb) => {
      try {
        extractAllowedExtension(file.originalname);
        cb(null, true);
      } catch (err) {
        cb(err as Error);
      }
    },
  });

  const handleUpload = (req: Request, res: Response, next: NextFunction) => {
    upload.single("file")(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }
      if (err instanceof DocumentValidationError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      if (err instanceof MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          res.status(413).json({ error: "File exceeds the 25 MB size limit." });
          return;
        }
        res.status(400).json({ error: err.message });
        return;
      }
      next(err);
    });
  };

  router.post("/", handleUpload, (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: "Please attach a file to upload." });
      return;
    }

    try {
      const result = uploadOrReplaceDocument(
        db,
        uploadDir,
        embeddingProvider,
        ingestTracker,
        {
          userId: req.userId!,
          originalName: req.file.originalname,
          mime: req.file.mimetype,
          buffer: req.file.buffer,
        },
      );
      res.status(result.replaced ? 200 : 201).json(result);
    } catch (err) {
      if (err instanceof DocumentValidationError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  router.post("/:id/replace", handleUpload, (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: "Please attach a file to upload." });
      return;
    }

    try {
      const result = uploadOrReplaceDocument(
        db,
        uploadDir,
        embeddingProvider,
        ingestTracker,
        {
          userId: req.userId!,
          originalName: req.file.originalname,
          mime: req.file.mimetype,
          buffer: req.file.buffer,
          targetDocId: String(req.params.id),
        },
      );
      res.status(200).json(result);
    } catch (err) {
      if (err instanceof DocumentValidationError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  router.get("/", (req, res) => {
    const documents = listDocuments(db, req.userId!);
    res.status(200).json({ documents });
  });

  router.get("/:id", (req, res) => {
    const document = getDocument(db, req.userId!, String(req.params.id));
    if (!document) {
      res.status(404).json({ error: "Document not found." });
      return;
    }
    res.status(200).json({ document });
  });

  router.delete("/:id", (req, res) => {
    const deleted = deleteDocument(
      db,
      uploadDir,
      req.userId!,
      String(req.params.id),
    );
    if (!deleted) {
      res.status(404).json({ error: "Document not found." });
      return;
    }
    res.status(200).json({ ok: true });
  });

  return router;
}
