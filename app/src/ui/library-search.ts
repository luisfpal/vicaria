// The library chats' way to the search: the words in the books worker, the meaning in the model's worker when it is here.
import type { Ask, Item } from "../ai/library-search";
import { books } from "./state";

export const librarySearch = (items: Item[]) => async (ask: Ask) => {
  const wanted = localStorage.getItem("vicaria.models.wanted")?.includes('"search"');
  const meaning = wanted ? await import("../models/search").then(m => m.meaningAcross(items.map(i => i.id), ask.queries)).catch(() => []) : [];
  return books.call("searchLibrary", [items, { ...ask, meaning }]);
};
