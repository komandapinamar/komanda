import "server-only";

import { currentStorefrontRead } from "@/lib/observability/storefront";
import { randomUUID } from "node:crypto";
import type { Pool, QueryResult } from "pg";
import {
  databaseLogContext,
  recordDatabaseLog,
} from "@/lib/observability/telemetry";

const writes = new Set(["INSERT", "UPDATE", "DELETE", "MERGE", "TRUNCATE", "COPY", "CALL"]);
const identifier = '(?:"[a-z_][a-z_0-9]*"|[a-z_][a-z_0-9]*)';
const target = new RegExp(
  `\\b(insert\\s+into|update|delete\\s+from|merge\\s+into|truncate(?:\\s+table)?|copy|call)\\s+(?:only\\s+)?(?:${identifier}\\.)?(${identifier})`,
  "gi",
);
const sqlNoise = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|(\$\w*\$)[\s\S]*?\1/g;

type Transaction = {
  id: string;
  wrote: boolean;
  identifiers: ReturnType<typeof databaseLogContext>;
};
type DatabaseError = { code?: unknown; constraint?: unknown };
type QueryInput = string | { text?: string };

function describeStatement(text: string) {
  const normalized = text.replace(sqlNoise, " ").trimStart();
  const command = normalized.match(/^[a-z]+/i)?.[0].toUpperCase();
  const candidates = command === "WITH" || (command && writes.has(command))
    ? [...normalized.matchAll(target)].filter((match) => {
        // Row-lock clauses in CTEs are reads.
        return !/\b(?:for|key|no)\s*$/i.test(normalized.slice(0, match.index)) &&
          !(match[1].toUpperCase() === "UPDATE" && match[2].toUpperCase() === "SET");
      })
    : [];
  return {
    command: normalized.match(/^rollback\s+(?:work\s+|transaction\s+)?to\b/i)
      ? "ROLLBACK TO"
      : command,
    candidates: candidates.map(([, clause, name]) => ({
      operation: clause.split(/\s+/)[0].toUpperCase(),
      table: name.replaceAll('"', ""),
    })),
  };
}

function errorAttributes(error: DatabaseError | undefined, schemaTables: ReadonlySet<string>) {
  const code = error?.code;
  const constraint = error?.constraint;
  return {
    ...(typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? { "db.response.status_code": code } : {}),
    ...(typeof constraint === "string" && /^[a-z_][a-z_0-9]{0,62}$/.test(constraint) &&
    [...schemaTables].some((table) => constraint.startsWith(`${table}_`))
      ? { "komanda.db.constraint": constraint } : {}),
  };
}

export function observeDatabaseWrites(pool: Pool, schemaTables: ReadonlySet<string>) {
  pool.on("connect", (client) => {
    let transaction: Transaction | undefined;
    client.once("end", () => {
      if (transaction?.wrote) {
        recordDatabaseLog("database.transaction", {
          "komanda.db.transaction_id": transaction.id,
          outcome: "unknown",
        }, transaction.identifiers);
      }
    });

    client.query = new Proxy(client.query, {
      apply(query, receiver, args: unknown[]) {
        const input = args[0] as QueryInput | undefined;
        const text = typeof input === "string" ? input : input?.text;
        // Query objects that manage their own streaming lifecycle are not used
        // by the application; leave their driver behavior intact.
        if (typeof text !== "string" || (typeof input === "object" && "submit" in input)) {
          return Reflect.apply(query, receiver, args);
        }
        const timing = currentStorefrontRead();
        const started = timing ? performance.now() : 0;
        const statement = describeStatement(text);
        const identifiers = databaseLogContext();

        function completed(error?: DatabaseError, result?: QueryResult | QueryResult[]) {
          if (timing) {
            timing.sqlCount++;
            timing.sqlMs += performance.now() - started;
          }
          const results = Array.isArray(result) ? result : [result];
          for (const item of results) {
            const command = item?.command ?? statement.command;
            if (command === "BEGIN" || command === "START") {
              if (!error) transaction ??= { id: randomUUID(), wrote: false, identifiers };
              continue;
            }
            const active = transaction;
            const transactionAttributes = active ? { "komanda.db.transaction_id": active.id } : {};
            if (statement.command === "ROLLBACK TO" || command === "COMMIT" || command === "ROLLBACK") {
              const savepoint = statement.command === "ROLLBACK TO";
              if (active?.wrote) {
                recordDatabaseLog("database.transaction", {
                  ...transactionAttributes,
                  "db.operation.name": statement.command ?? command,
                  outcome: error ? "failed" : savepoint ? "savepoint_rolled_back" :
                    command === "COMMIT" ? "committed" : "rolled_back",
                  ...errorAttributes(error, schemaTables),
                }, active.identifiers);
              }
              if (!savepoint && !error) transaction = undefined;
              continue;
            }
            const isWriteCommand = command !== undefined && writes.has(command);
            const movement = isWriteCommand
              ? statement.candidates.find(({ operation }) => operation === command)
              : statement.command === "WITH" ? statement.candidates[0] : undefined;
            const operation = movement?.operation ?? (isWriteCommand ? command : undefined);
            if (!operation) continue;
            if (active) active.wrote = true;
            recordDatabaseLog("database.write", {
              ...transactionAttributes,
              "db.system.name": "postgresql",
              "db.operation.name": operation,
              ...(movement && schemaTables.has(movement.table) ? { "db.collection.name": movement.table } : {}),
              ...(isWriteCommand && typeof item?.rowCount === "number" ? { "komanda.db.affected_rows": item.rowCount } : {}),
              outcome: error ? "failed" : active ? "executed" : "committed",
              ...errorAttributes(error, schemaTables),
            }, identifiers ?? active?.identifiers);
          }
        }

        // Observe both paths: pg-pool calls the callback overload, while
        // Drizzle usually calls the promise overload on transaction clients.
        const observe = (error?: DatabaseError, result?: QueryResult | QueryResult[]) => {
          try { completed(error, result); } catch { /* Keep the driver result intact. */ }
        };
        const callbackIndex = args.findIndex((value, index) => index > 0 && typeof value === "function");
        if (callbackIndex !== -1) {
          const callback = args[callbackIndex] as (...values: unknown[]) => unknown;
          args[callbackIndex] = function (
            this: unknown,
            ...values: [error?: DatabaseError | null, result?: QueryResult | QueryResult[]]
          ) {
            const [error, result] = values;
            observe(error ?? undefined, result);
            return Reflect.apply(callback, this, values);
          };
        }

        let result: unknown;
        try {
          result = Reflect.apply(query, receiver, args);
        } catch (error) {
          observe(error as DatabaseError);
          throw error;
        }
        if (callbackIndex !== -1 || !(result instanceof Promise)) return result;
        return result.then((value) => {
          observe(undefined, value);
          return value;
        }, (error) => {
          observe(error);
          throw error;
        });
      },
    });
  });
}
