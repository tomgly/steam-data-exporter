/* Steam Data Exporter — run on your own steamcommunity.com profile or badges page. */

void (async () => {
    "use strict";

    const VERSION = "1.0.0";
    const now = new Date();
    const warnings = [];

    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const pad = n => String(n).padStart(2, "0");
    const clean = s => String(s ?? "").replace(/\s+/g, " ").trim();
    const text = (el, selector) => clean(el?.querySelector(selector)?.textContent);

    const num = value => {
        if (value == null || clean(value) === "") return null;
        const n = Number(clean(value).replace(/,/g, ""));
        return Number.isFinite(n) ? n : null;
    };

    const match = (s, re) => num(String(s ?? "").match(re)?.[1]);
    const sum = (items, fn) => items.reduce((n, item) => n + (fn(item) ?? 0), 0);
    const warn = (section, message) => warnings.push({ section, message });
    const setKey = (appId, foil) => `${appId}:${Number(foil)}`;

    const profileUrl = location.href.match(
        /^https:\/\/steamcommunity\.com\/(?:id|profiles)\/[^/?#]+/
    )?.[0];

    if (!profileUrl) {
        throw new Error("Open your Steam Community profile or badges page.");
    }

    const cardName = s => clean(s)
        .replace(/^\(\d+\)\s*/, "")
        .replace(/\s*\((?:Foil Trading Card|Trading Card|Foil)\)\s*$/i, "");

    const cardKey = s => cardName(s)
        .normalize("NFKC")
        .replace(/[‘’]/g, "'")
        .replace(/[“”]/g, '"')
        .toLowerCase();

    function date(value) {
        const raw = clean(value).replace(/^Unlocked\s*/i, "");
        if (!raw) return null;

        const m = raw.match(
            /^([A-Za-z]+)\s+(\d{1,2})(?:,\s*(\d{4}))?\s*@\s*(\d{1,2}):(\d{2})\s*(am|pm)$/i
        );

        if (!m) {
            warn("dates", `Unrecognized date: ${raw}`);
            return null;
        }

        const month = "jan feb mar apr may jun jul aug sep oct nov dec"
            .split(" ").indexOf(m[1].slice(0, 3).toLowerCase());

        let year = Number(m[3] ?? now.getFullYear());
        const day = Number(m[2]);
        const hour = Number(m[4]) % 12 + (m[6].toLowerCase() === "pm" ? 12 : 0);
        const minute = Number(m[5]);

        if (month < 0 || Number(m[4]) < 1 || Number(m[4]) > 12 || minute > 59) {
            warn("dates", `Invalid date: ${raw}`);
            return null;
        }

        if (!m[3] && new Date(year, month, day, hour, minute) > now) year--;

        const check = new Date(year, month, day);

        if (check.getMonth() !== month || check.getDate() !== day) {
            warn("dates", `Invalid date: ${raw}`);
            return null;
        }

        return `${year}-${pad(month + 1)}-${pad(day)}T${pad(hour)}:${pad(minute)}:00`;
    }

    async function request(url, json = false, retries = 3) {
        for (let i = 0; i < retries; i++) {
            try {
                const response = await fetch(url, {
                    credentials: "include",
                    cache: "no-store"
                });

                if (response.ok) {
                    return json ? await response.json() : await response.text();
                }

                const error = new Error(`HTTP ${response.status}`);
                error.permanent = response.status < 500 && response.status !== 429;
                throw error;
            } catch (error) {
                if (error.permanent || i === retries - 1) throw error;
                await sleep(1500 * (i + 1));
            }
        }
    }

    const documentAt = async url => new DOMParser().parseFromString(
        await request(url), "text/html"
    );

    async function attempt(section, fn) {
        try {
            return await fn();
        } catch (error) {
            warn(section, error.message);
            return null;
        }
    }

    function drops(s) {
        return {
            drops_earned: match(s, /Card drops earned:\s*([\d,]+)/i),
            drops_received: match(s, /Card drops received:\s*([\d,]+)/i),
            drops_remaining: /no card drops remaining/i.test(s)
                ? 0 : match(s, /([\d,]+)\s+card drops? remaining/i),
            booster_eligible: /not currently eligible|not eligible for a booster/i.test(s)
                ? false : /(?:now|currently) eligible for a booster pack/i.test(s)
                    ? true : null
        };
    }

    function newSet(game, appId, foil, level, dropData = {}) {
        return {
            game,
            app_id: appId,
            foil,
            badge_level: level,
            max_badge_level: foil ? 1 : 5,
            ...drops(""),
            ...(foil ? {} : dropData),
            cards_required: null,
            cards_owned: null,
            cards_missing: null,
            complete_sets: null,
            craftable_levels: null,
            can_craft: null,
            cards: []
        };
    }

    console.log(`Steam Data Exporter v${VERSION}`);
    console.log("Exporting Steam data...");

    const [profileDoc, badgeDoc] = await Promise.all([
        documentAt(`${profileUrl}/?l=english`),
        documentAt(`${profileUrl}/badges/?l=english`)
    ]);

    const badgeText = clean(badgeDoc.body.textContent);

    function profileCount(path) {
        const link = profileDoc.querySelector(
            `.profile_count_link a[href*="${path}"]`
        );

        return num(text(link, ".profile_count_link_total"));
    }

    const profile = {
        name: text(profileDoc, ".actual_persona_name") || null,
        steam_id: profileUrl.match(/\/profiles\/(\d+)/)?.[1] ??
            profileDoc.documentElement.innerHTML.match(/"steamid"\s*:\s*"(\d{17})"/)?.[1] ??
            null,
        url: `${profileUrl}/`,
        level: match(text(badgeDoc, ".friendPlayerLevel"), /(\d+)/),
        xp: match(text(badgeDoc, ".profile_xp_block"), /XP\s*([\d,]+)/i) ??
            match(badgeText, /Level\s+\d+\s+XP\s*([\d,]+)/i),
        xp_to_next_level: match(badgeText, /([\d,]+)\s+XP\s+to reach Level/i)
    };

    const expectedGames = profileCount("/games");
    const badges = new Map();
    const sets = new Map();
    const failedPages = [];

    const pageCount = Math.max(1, ...[
        ...badgeDoc.querySelectorAll(".pageLinks a, .pageLinks span")
    ].map(el => num(el.textContent)).filter(Number.isFinite));

    for (let page = 1; page <= pageCount; page++) {
        const doc = page === 1 ? badgeDoc : await attempt(
            `badges:${page}`,
            () => documentAt(`${profileUrl}/badges/?p=${page}&l=english`)
        );

        if (!doc) {
            failedPages.push(page);
            continue;
        }

        for (const row of doc.querySelectorAll(".badge_row")) {
            const titleEl = row.querySelector(".badge_title")?.cloneNode(true);

            titleEl?.querySelectorAll("a, .badge_view_details, .badge_title_stats")
                .forEach(el => el.remove());

            const title = clean(titleEl?.textContent).replace(/\s*View details$/i, "");
            const href = row.querySelector(
                'a[href*="/gamecards/"], a[href*="/badges/"]'
            )?.getAttribute("href");

            const url = href ? new URL(href, profileUrl).href : null;
            const appId = match(url, /\/gamecards\/(\d+)/);
            const badgeId = match(url, /\/badges\/(\d+)/);
            const foil = /foil badge/i.test(title) || /[?&]border=1/.test(url ?? "");
            const game = appId === null ? null : title.replace(/\s*[-–]?\s*Foil Badge$/i, "");
            const description = text(row, ".badge_info_description");
            const name = text(row, ".badge_info_title") || title;
            const level = match(description, /Level\s+(\d+)/i);
            const xp = match(description, /([\d,]+)\s*XP/i);

            if (xp !== null) {
                const key = appId !== null ? `game:${setKey(appId, foil)}`
                    : badgeId !== null ? `badge:${badgeId}` : `name:${name}:${xp}`;

                badges.set(key, {
                    name,
                    game,
                    app_id: appId,
                    badge_id: badgeId,
                    level,
                    xp,
                    foil,
                    unlocked_at: date(text(row, ".badge_info_unlocked"))
                });
            }

            if (appId !== null && !sets.has(setKey(appId, foil))) {
                sets.set(setKey(appId, foil), newSet(
                    game, appId, foil,
                    level ?? (xp === null ? 0 : null),
                    drops(clean(row.textContent))
                ));
            }
        }

        if (page < pageCount) await sleep(400);
    }

    const inventory = await attempt("inventory", async () => {
        if (!profile.steam_id) throw new Error("Steam ID unavailable.");

        const cards = new Map();
        const seenAssets = new Set();
        const seenCursors = new Set();
        let cursor = null;

        do {
            const url = new URL(
                `https://steamcommunity.com/inventory/${profile.steam_id}/753/6`
            );

            url.searchParams.set("l", "english");
            url.searchParams.set("count", "2000");

            if (cursor) url.searchParams.set("start_assetid", cursor);

            const data = await request(url.href, true);

            if (!data.success) throw new Error("Inventory unavailable.");

            const descriptions = new Map(
                (data.descriptions ?? []).map(d => [`${d.classid}:${d.instanceid}`, d])
            );

            for (const asset of data.assets ?? []) {
                if (seenAssets.has(asset.assetid)) continue;
                seenAssets.add(asset.assetid);

                const d = descriptions.get(`${asset.classid}:${asset.instanceid}`);

                if (!d) throw new Error("Incomplete inventory response.");

                const tags = d.tags ?? [];

                if (!tags.some(t => t.internal_name === "item_class_2")) continue;

                const gameTag = tags.find(t => t.category === "Game");
                const foil = tags.some(t => t.internal_name === "cardborder_1");
                const appId = match(gameTag?.internal_name, /app_(\d+)/) ??
                    num(d.market_fee_app);

                const name = cardName(d.name);
                const key = `${setKey(appId, foil)}:${cardKey(name)}`;
                const quantity = num(asset.amount) ?? 1;

                if (cards.has(key)) {
                    cards.get(key).quantity += quantity;
                } else {
                    cards.set(key, {
                        name,
                        game: gameTag?.localized_tag_name ?? null,
                        app_id: appId,
                        foil,
                        quantity,
                        marketable: d.marketable == null ? null : Number(d.marketable) === 1,
                        tradable: d.tradable == null ? null : Number(d.tradable) === 1
                    });
                }
            }

            cursor = data.more_items ? data.last_assetid : null;

            if (data.more_items && (!cursor || seenCursors.has(cursor))) {
                throw new Error("Inventory pagination failed.");
            }

            if (cursor) {
                seenCursors.add(cursor);
                await sleep(800);
            }
        } while (cursor);

        return [...cards.values()];
    });

    const inventorySets = new Map();

    for (const card of inventory ?? []) {
        const key = setKey(card.app_id, card.foil);

        if (!inventorySets.has(key)) inventorySets.set(key, new Map());

        inventorySets.get(key).set(cardKey(card.name), card);

        if (card.app_id !== null && !sets.has(key)) {
            sets.set(key, newSet(card.game, card.app_id, card.foil, null));
        }
    }

    const unmatched = new Set(inventory ?? []);
    const failedSets = [];

    for (const [key, set] of sets) {
        const success = await attempt(`card_set:${key}`, async () => {
            const url = new URL(`${profileUrl}/gamecards/${set.app_id}/`);

            url.searchParams.set("l", "english");

            if (set.foil) url.searchParams.set("border", "1");

            const doc = await documentAt(url.href);
            const body = clean(doc.body.textContent);
            const level = match(text(doc, ".badge_info_description"), /Level\s+(\d+)/i);

            if (level !== null) {
                set.badge_level = level;
            } else if (/you have not earned this badge|badge not earned/i.test(body)) {
                set.badge_level = 0;
            }

            if (!set.foil) {
                for (const [field, value] of Object.entries(drops(body))) {
                    if (value !== null) set[field] = value;
                }
            }

            const owned = inventorySets.get(key) ?? new Map();
            const cards = new Map();

            for (const el of doc.querySelectorAll(".badge_card_set_card")) {
                const name = cardName(text(el, ".badge_card_set_text"));

                if (!name) continue;

                const normalized = cardKey(name);
                const item = owned.get(normalized);

                if (item) unmatched.delete(item);

                cards.set(normalized, {
                    name,
                    quantity: inventory === null ? null : item?.quantity ?? 0
                });
            }

            if (!cards.size) throw new Error("Card set unavailable.");

            set.cards = [...cards.values()];
            set.cards_required = cards.size;

            if (inventory !== null) {
                if ([...owned.keys()].some(k => !cards.has(k))) {
                    for (const card of set.cards) {
                        if (card.quantity === 0) card.quantity = null;
                    }

                    throw new Error("Inventory and card set names do not match.");
                }

                set.cards_owned = set.cards.filter(c => c.quantity > 0).length;
                set.cards_missing = set.cards_required - set.cards_owned;
                set.complete_sets = Math.min(...set.cards.map(c => c.quantity));

                if (set.badge_level !== null) {
                    set.craftable_levels = Math.min(
                        set.complete_sets,
                        Math.max(0, set.max_badge_level - set.badge_level)
                    );

                    set.can_craft = set.craftable_levels > 0;
                }
            }

            if (set.badge_level !== null && set.badge_level >= set.max_badge_level) {
                set.craftable_levels = 0;
                set.can_craft = false;
            }

            return true;
        });

        if (!success) failedSets.push(key);

        await sleep(400);
    }

    function normalizeGames(items) {
        const games = new Map();

        for (const item of items) {
            if (!item || typeof item !== "object") continue;

            const appId = num(item.appid ?? item.app_id ?? item.appID ?? item.appId);
            const name = clean(item.name ?? item.title ?? item.app_name);

            if (!Number.isInteger(appId) || appId <= 0 || !name) continue;

            const minutes = num(
                item.playtime_forever ??
                item.playtime_minutes ??
                item.playtimeForever ??
                item.minutes_played
            );

            const hours = num(item.hours_forever ?? item.hoursOnRecord);

            games.set(appId, {
                app_id: appId,
                name,
                playtime_minutes: minutes ??
                    (hours === null ? null : Math.round(hours * 60))
            });
        }

        return [...games.values()];
    }

    function findGames(value, depth = 0) {
        if (!value || depth > 10) return [];

        if (typeof value === "string") {
            if (!/^\s*[\[{]/.test(value)) return [];

            try {
                return findGames(JSON.parse(value), depth + 1);
            } catch {
                return [];
            }
        }

        if (typeof value !== "object") return [];

        const direct = Array.isArray(value) ? normalizeGames(value) : [];
        const nested = Object.values(value).map(v => findGames(v, depth + 1));

        return [direct, ...nested].sort((a, b) => b.length - a.length)[0] ?? [];
    }

    const games = await attempt("games", async () => {
        let best = [];

        function consider(value) {
            const found = findGames(value);

            if (found.length > best.length) best = found;
        }

        const doc = await documentAt(`${profileUrl}/games/?tab=all&l=english`);

        for (const el of doc.querySelectorAll("*")) {
            for (const attr of el.attributes) {
                if (attr.name.startsWith("data-")) consider(attr.value);
            }
        }

        for (const script of doc.querySelectorAll("script")) {
            if (script.type === "application/json") consider(script.textContent);

            const raw = script.textContent.match(
                /rgGames\s*=\s*(\[[\s\S]*?\])\s*;/
            )?.[1];

            if (raw) consider(raw);
        }

        consider([...doc.querySelectorAll(".gameListRow")].map(el => ({
            appid: el.querySelector('a[href*="/app/"]')
                ?.getAttribute("href")?.match(/\/app\/(\d+)/)?.[1],
            name: text(el, ".gameListRowItemName"),
            hoursOnRecord: match(clean(el.textContent), /([\d,.]+)\s*hrs/i)
        })));

        if (best.length && best.length === expectedGames) return best;

        try {
            const xml = new DOMParser().parseFromString(
                await request(`${profileUrl}/games/?tab=all&xml=1&l=english`),
                "application/xml"
            );

            consider([...xml.querySelectorAll("gamesList > games > game")].map(el => ({
                appID: text(el, "appID"),
                name: text(el, "name"),
                hoursOnRecord: text(el, "hoursOnRecord")
            })));
        } catch {}

        if (best.length && best.length === expectedGames) return best;

        if (profile.steam_id) {
            try {
                const url = new URL(`${profileUrl}/games/ajaxgetgames/`);

                url.searchParams.set("l", "english");
                url.searchParams.set("tab", "all");

                consider(await request(url.href, true, 1));
            } catch {}
        }

        if (best.length || expectedGames === 0) return best;

        throw new Error("Games list unavailable.");
    });

    const badgeList = [...badges.values()].sort(
        (a, b) => b.xp - a.xp || a.name.localeCompare(b.name)
    );

    const cardProgress = [...sets.values()].sort(
        (a, b) => (a.game ?? "").localeCompare(b.game ?? "") ||
            Number(a.foil) - Number(b.foil)
    );

    const normalSets = cardProgress.filter(s => !s.foil);
    const badgeXp = sum(badgeList, b => b.xp);
    const totalCards = inventory === null ? null : sum(inventory, c => c.quantity);
    const unmatchedCards = inventory === null ? null : sum([...unmatched], c => c.quantity);

    const badgeComplete = !failedPages.length &&
        profile.xp !== null && badgeXp === profile.xp;

    const cardComplete = inventory !== null &&
        !failedPages.length && !failedSets.length && unmatchedCards === 0;

    const dropComplete = !failedPages.length &&
        !failedSets.length &&
        normalSets.every(s => s.drops_remaining !== null);

    const craftComplete = cardComplete &&
        cardProgress.every(s => s.craftable_levels !== null);

    if (!badgeComplete) {
        warn("validation", "Badge XP could not be fully verified.");
    }

    if (!cardComplete) {
        warn("validation", "Card data could not be fully verified.");
    }

    if (!dropComplete) {
        warn("validation", "Card drop data could not be fully verified.");
    }

    if (!craftComplete) {
        warn("validation", "Badge crafting data could not be fully verified.");
    }

    const output = {
        version: VERSION,
        exported_at: now.toISOString(),
        profile,
        summary: {
            badges: badgeList.length,
            badge_xp: badgeXp,
            owned_games: expectedGames,
            listed_games: games?.length ?? null,
            trading_cards: totalCards,
            unique_trading_cards: inventory?.length ?? null,
            card_sets: cardProgress.length,
            remaining_card_drops: dropComplete
                ? sum(normalSets, s => s.drops_remaining) : null,
            craftable_badges: craftComplete
                ? sum(cardProgress, s => s.craftable_levels) : null
        },
        badges: badgeList,
        card_progress: cardProgress,
        inventory: inventory?.sort(
            (a, b) => (a.game ?? "").localeCompare(b.game ?? "") ||
                Number(a.foil) - Number(b.foil) ||
                a.name.localeCompare(b.name)
        ) ?? null,
        games: games?.sort((a, b) => a.name.localeCompare(b.name)) ?? null,
        validation: {
            badges_complete: badgeComplete,
            cards_complete: cardComplete,
            drops_complete: dropComplete,
            crafting_complete: craftComplete,
            games_retrieved: games !== null,
            unmatched_cards: unmatchedCards,
            failed_badge_pages: failedPages,
            failed_card_sets: failedSets,
            unlocked_at_timezone: null,
            missing_date_year_policy: "most_recent_non_future_year"
        },
        warnings
    };

    const filename = `steam-export-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`;

    const url = URL.createObjectURL(new Blob(
        [JSON.stringify(output, null, 2)],
        { type: "application/json;charset=utf-8" }
    ));

    const anchor = document.createElement("a");

    anchor.href = url;
    anchor.download = filename;

    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);

    console.log(`Export completed: ${filename}`);

    if (warnings.length) {
        console.warn(`Export completed with ${warnings.length} warning(s). See JSON for details.`);
    }
})().catch(error => console.error(`Export failed: ${error.message}`));
