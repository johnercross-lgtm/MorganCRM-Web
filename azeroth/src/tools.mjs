import { buildContext } from './context.mjs';
import { findOpportunities } from './analytics/opportunities.mjs';
import { evaluateRecipe } from './analytics/craft.mjs';
import { liquidity, priceFlags } from './analytics/prices.mjs';
import { normalizeBook } from './analytics/book.mjs';
import { formatCopper } from './money.mjs';
import { portfolioView, characterView, statusView } from './views.mjs';

/**
 * The tool layer for a FUTURE AI analyst. Nothing here calls a language model: every tool is an ordinary, deterministic function
 * over the local database, with a JSON-schema description a model could be given. The analyst, when it exists, only chooses which
 * tool to call and explains the answer; it must never produce the numbers itself. The tab works fully without any AI key.
 *
 * Every tool is read-only: nothing here buys, sells, posts or touches the game.
 */
export const TOOL_DEFINITIONS = [
  { name: 'get_market_status', description: 'Состояние рынка: какой дом, время снимка, свежесть данных, состояние источников.', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'search_items', description: 'Поиск предметов аукциона по названию или номеру, с ценой, оценкой ликвидности и флагами выбросов.', input_schema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, required: ['query'], additionalProperties: false } },
  { name: 'get_item_price', description: 'Текущая цена и рынок одного предмета (копейки, целые медные монеты).', input_schema: { type: 'object', properties: { item_id: { type: 'integer' } }, required: ['item_id'], additionalProperties: false } },
  { name: 'get_order_book', description: 'Стакан заявок предмета (если загружен): уровни цен и количество.', input_schema: { type: 'object', properties: { item_id: { type: 'integer' } }, required: ['item_id'], additionalProperties: false } },
  { name: 'evaluate_recipe', description: 'Себестоимость, прибыль и рентабельность рецепта на заданное число изготовлений по стакану заявок.', input_schema: { type: 'object', properties: { rkey: { type: 'string' }, count: { type: 'integer', minimum: 1 } }, required: ['rkey', 'count'], additionalProperties: false } },
  { name: 'list_opportunities', description: 'Торговые возможности детерминированного движка (рецепты, недооценённые товары, перепродажа, цепочки) с капиталом, прибылью, рисками и объяснением. Пусто, если данные устарели.', input_schema: { type: 'object', properties: { kind: { type: 'string', enum: ['recipe', 'chain', 'undervalued', 'resale', 'vendor_flip'] }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, additionalProperties: false } },
  { name: 'get_character', description: 'Персонаж: уровень, навыки профессий, известные рецепты, золото и инвентарь (только введённое пользователем).', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'get_portfolio_summary', description: 'Портфель: капитал, стоимость инвентаря, реализованная прибыль (по проданным единицам) и потенциал.', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
];

export function callTool(name, args, { store, collector, nowSec }) {
  const ctx = buildContext(store, nowSec);
  switch (name) {
    case 'get_market_status': return statusView(store, collector, nowSec);
    case 'search_items': {
      const q = String(args.query ?? '').toLowerCase();
      const found = [];
      for (const [id, row] of ctx.rows) {
        const item = ctx.items.get(id);
        if (!(String(id) === q || item?.name?.toLowerCase().includes(q))) continue;
        found.push({ itemId: id, name: item?.name, ask: row.ask, median: row.median, listed: row.listed, soldEstimate: row.vol24, liquid: liquidity(row, ctx.settings).ok, outlier: priceFlags(row, ctx.settings).outlier });
        if (found.length >= (args.limit ?? 10)) break;
      }
      return { items: found, freshness: ctx.freshness };
    }
    case 'get_item_price': {
      const row = ctx.rows.get(args.item_id);
      if (!row) return { error: 'нет рыночных данных по предмету', freshness: ctx.freshness };
      return { itemId: args.item_id, name: ctx.items.get(args.item_id)?.name, row, liquidity: liquidity(row, ctx.settings), flags: priceFlags(row, ctx.settings), freshness: ctx.freshness, display: { ask: formatCopper(row.ask), median: formatCopper(row.median) } };
    }
    case 'get_order_book': {
      const book = ctx.books.get(args.item_id);
      return book ? { itemId: args.item_id, levels: normalizeBook(book) } : { error: 'стакан не загружен' };
    }
    case 'evaluate_recipe': {
      const recipe = ctx.recipes.find((r) => r.rkey === args.rkey);
      return recipe ? evaluateRecipe(recipe, args.count, ctx) : { error: 'рецепт не найден' };
    }
    case 'list_opportunities': {
      const result = findOpportunities(ctx, { capital: ctx.portfolio.cash ?? null });
      return { ...result, items: result.items.filter((o) => !args.kind || o.kind === args.kind).slice(0, args.limit ?? 10) };
    }
    case 'get_character': return characterView(store, nowSec, ctx);
    case 'get_portfolio_summary': return portfolioView(store, nowSec);
    default: return { error: `неизвестный инструмент: ${name}` };
  }
}
