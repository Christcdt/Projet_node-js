import { Route } from "@carnet/framework";
import { auth } from "@carnet/framework/middlewares"; // <-- Ajout de l'import
import { login, register } from "../controllers/auth.ts";
import { LoginSchema, RegisterSchema } from "../schemas/auth.ts";

// Tes routes existantes
Route.post("/auth/register", register, { body: RegisterSchema }).name("auth.register");
Route.post("/auth/login", login, { body: LoginSchema }).name("auth.login");

// --- AJOUT DE LA PR 4.6 (Profil et avatar) ---
import * as users from "../controllers/users.ts";
import { ProfileUpdate } from "../schemas/users.ts";

Route.group({ prefix: "/me", as: "me.", middleware: [auth()] }, () => {
  Route.get("/", users.me).name("show");
  Route.patch("/", users.update, { body: ProfileUpdate }).name("update");
  
  // La route d'upload avec l'option pour le middleware de fichier (FILE-01)
  Route.put("/avatar", users.uploadAvatar, { 
    upload: { field: "avatar", required: true } 
  }).name("avatar");
});

// GET /users/{userId}/avatar (nom « users.avatar ») est déjà déclarée dans routes/journeys.ts :
// la redéclarer ici fait échouer le démarrage (nom de route dupliqué).