import { Route } from "@carnet/framework";
import { login, register } from "../controllers/auth.ts";
import { LoginSchema, RegisterSchema } from "../schemas/auth.ts";

Route.post("/auth/register", register, { body: RegisterSchema }).name("auth.register");
Route.post("/auth/login", login, { body: LoginSchema }).name("auth.login");