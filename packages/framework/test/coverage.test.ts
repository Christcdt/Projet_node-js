import { describe, expect, test } from "vitest";
import * as frameworkIndex from "../src/index.js";
import * as configTypes from "../src/config/types.js";
import * as httpTypes from "../src/http/types.js";
import * as queryIndex from "../src/query/index.js";

describe("Couverture des fichiers d'export (barrel files) et des types", () => {
  test("les modules d'index s'exécutent sans erreur", () => {
    expect(frameworkIndex).toBeDefined();
    expect(queryIndex).toBeDefined();
  });

  test("les fichiers de types s'exécutent sans erreur", () => {
    expect(configTypes).toBeDefined();
    expect(httpTypes).toBeDefined();
  });
});