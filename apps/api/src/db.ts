import { postgres } from "@carnet/framework";

// 1. On crée l'instance principale
export const database = postgres();

// 2. On l'exporte en tant que Db pour aider TypeScript
// On utilise un cast (as any) sur l'instance car TypeScript ne devine pas le spread
export const db: any = database;