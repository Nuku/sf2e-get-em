const MODULE_ID = "sf2e-get-em";
const EFFECT_UUID = "Compendium.sf2e.feat-effects.Item.ey2zSEnprAGgvrij";
const APPLY_QUERY = `${MODULE_ID}.apply`;
const RANGE = 60;
const DEBUG_LIMIT = 100;
const debugLog = [];
const usingActions = new Set();
const choosing = new Set();
const applying = new Map();

Hooks.once("init", () => {
    if (game.system.id !== "sf2e") return;
    game.settings.register(MODULE_ID, "debug", {
        name: "Debug logging",
        hint: "Record Get 'Em! activation, ally eligibility, and effect delivery in this client's console.",
        scope: "client",
        config: true,
        type: Boolean,
        default: false,
    });
    game.modules.get(MODULE_ID).api = {
        getDebugLog: () => JSON.stringify({ ...runtimeInfo(), debugEnabled: isDebugEnabled(), events: debugLog }, null, 2),
    };
    Hooks.once("ready", () => debug("ready", runtimeInfo()));

    CONFIG.queries[APPLY_QUERY] = async ({ messageId }, { user }) => {
        const message = typeof messageId === "string" ? game.messages.get(messageId) : null;
        debug("GM request received", { messageId, messageAvailable: !!message, senderAvailable: !!user });
        if (!game.user.isGM || !message || !user) throw new Error("Get 'Em! request could not be verified.");
        return apply(message, user);
    };

    Hooks.on("createChatMessage", (message, _options, userId) => {
        if (userId !== game.user.id || !getAction(message)) return;
        const fromSheet = !!message.getFlag(MODULE_ID, "actionUuid");
        debug("Get 'Em! chat card created", { messageId: message.id, fromSheet });
        if (!fromSheet) void use(message);
    });

    Hooks.on("createItem", (item) => {
        if (!isDebugEnabled() || item.type !== "effect") return;
        const messageId = item.getFlag(MODULE_ID, "messageId");
        if (!messageId && item.sourceId !== EFFECT_UUID && item.slug !== "effect-get-em") return;
        const mark = item.system.rules.find((rule) => rule.key === "TokenMark");
        const choice = item.system.rules.find((rule) => rule.key === "ChoiceSet");
        debug("Get 'Em! effect observed", {
            messageId: messageId ?? null,
            actorUuid: item.actor?.uuid,
            origin: item.system.context?.origin?.actor,
            target: mark?.uuid,
            markIgnored: mark?.ignored ?? false,
            selection: choice?.selection,
            expired: item.isExpired,
        });
    });

    // Capture the sheet's Use click before either SF2e or Toolbelt handles it.
    document.addEventListener("click", onUseClick, { capture: true });

    Hooks.on("renderChatMessageHTML", (message, html) => {
        if (!getAction(message)) return;
        let button = html.querySelector("button[data-action=applyEffect]");
        if (message.author?.id !== game.user.id || message.getFlag(MODULE_ID, "applied")) {
            button?.remove();
            return;
        }
        if (!button && message.getFlag(MODULE_ID, "actionUuid")) {
            const content = html.querySelector(".message-content");
            if (!content) return;
            button = document.createElement("button");
            button.type = "button";
            button.textContent = game.i18n.localize("PF2E.Action.ApplyEffect");
            content.append(button);
        }
        if (!button) return;
        button.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopImmediatePropagation();
            void use(message);
        }, { capture: true });
    });
});

function isDebugEnabled() {
    return game.settings.get(MODULE_ID, "debug");
}

function runtimeInfo() {
    const toolbelt = game.modules.get("pf2e-toolbelt");
    return {
        foundry: game.version,
        sf2e: game.system.version,
        module: game.modules.get(MODULE_ID).version,
        toolbelt: toolbelt?.active ? toolbelt.version : null,
        isGM: game.user.isGM,
    };
}

function debug(event, details) {
    if (!isDebugEnabled()) return;
    const entry = { time: new Date().toISOString(), event, ...details };
    debugLog.push(entry);
    if (debugLog.length > DEBUG_LIMIT) debugLog.shift();
    console.info(`[${MODULE_ID}]`, event, entry);
}

function getAction(message) {
    const uuid = message.getFlag(MODULE_ID, "actionUuid");
    const action = typeof uuid === "string"
        ? fromUuidSync(uuid)
        : message.flags.sf2e?.context?.type === "self-effect" ? message.item : null;
    return isGetEm(action) ? action : null;
}

function isGetEm(item) {
    return item?.actor && item.slug === "get-em" && item.system.selfEffect?.uuid === EFFECT_UUID;
}

function onUseClick(event) {
    const button = event.target?.closest?.("button[data-action=use-action], button.use-action");
    const pressed = button ?? (isDebugEnabled() ? event.target?.closest?.("button, a[data-action]") : null);
    const row = pressed?.closest("[data-item-id]");
    if (!row) {
        if (button) debug("Use button has no item row", { action: button.dataset.action });
        return;
    }
    const appId = row.closest("[data-appid]")?.dataset.appid;
    const item = row.dataset.uuid
        ? fromUuidSync(row.dataset.uuid)
        : ui.windows?.[appId]?.actor?.items.get(row.dataset.itemId);
    const recognized = !!isGetEm(item);
    if (button || recognized) {
        debug("Sheet button inspected", {
            useButton: !!button,
            action: pressed.dataset.action,
            rowHasUuid: !!row.dataset.uuid,
            itemResolved: !!item,
            slug: item?.slug,
            selfEffect: item?.system.selfEffect?.uuid,
            recognized,
            actorOwned: item?.actor?.isOwner,
        });
    }
    if (!button || !recognized || !item.actor.isOwner) return;

    event.preventDefault();
    event.stopImmediatePropagation();
    void useFromSheet(item, event);
}

async function useFromSheet(item, event) {
    if (usingActions.has(item.uuid)) return;
    usingActions.add(item.uuid);
    try {
        const plan = await choosePlan(item);
        if (!plan) return;
        const draft = await item.toMessage(event, { create: false, actualUse: true });
        if (!draft) throw new Error("Get 'Em! could not create its chat card.");
        const data = draft.toObject();
        (data.flags ??= {})[MODULE_ID] = { actionUuid: item.uuid, plan };
        const message = await draft.constructor.create(data, { renderSheet: false });
        if (!message) throw new Error("Get 'Em! could not create its chat card.");
        await use(message);
    } catch (error) {
        debug("Sheet use failed", { reason: error.message });
        ui.notifications.warn(error.message);
        console.warn(MODULE_ID, error);
    } finally {
        usingActions.delete(item.uuid);
    }
}

async function choosePlan(action, speakerToken) {
    debug("Target check", { targets: game.user.targets.size, sceneId: canvas.scene?.id, actorUuid: action.actor.uuid });
    if (game.user.targets.size !== 1) {
        throw new Error("Get 'Em! requires exactly one targeted enemy.");
    }
    const [target] = game.user.targets;
    const scene = canvas.scene;
    if (!canvas.ready || !scene) throw new Error("Open the envoy's scene to use Get 'Em!.");
    const actor = action.actor;
    const candidates = [
        ...canvas.tokens.controlled,
        speakerToken,
        actor.token?.object,
        ...canvas.tokens.placeables,
    ];
    const origin = candidates.find((token) => token?.actor?.uuid === actor.uuid && token.document.parent === scene);
    validateTokens(action, origin, target, game.user);

    const choice = await foundry.applications.api.DialogV2.wait({
        window: { title: "Get 'Em!" },
        content: "<p>Use Lead by Example?</p>",
        buttons: [
            { action: "one", label: "Get 'Em! (1 action)", default: true },
            { action: "two", label: "Lead by Example (2 actions)" },
        ],
        rejectClose: false,
    });
    debug("Lead by Example prompt closed", { choice, originId: origin.id, targetId: target.id });
    if (choice !== "one" && choice !== "two") return null;
    return { sceneId: scene.id, originId: origin.id, targetId: target.id, lead: choice === "two" };
}

async function use(message) {
    if (choosing.has(message.id) || message.getFlag(MODULE_ID, "applied")) return;
    choosing.add(message.id);
    try {
        let plan = message.getFlag(MODULE_ID, "plan");
        if (!plan) {
            plan = await choosePlan(getAction(message), message.token?.object);
            if (!plan) return;
            await message.setFlag(MODULE_ID, "plan", plan);
        }

        const context = resolveUse(message, game.user);
        let allyCount;
        if (context.recipients.every((actor) => actor.isOwner)) {
            debug("Applying as initiating user", { messageId: message.id });
            allyCount = await apply(message, game.user);
        } else {
            const activeGMs = game.users.filter((user) => user.active && user.isGM);
            const gm = activeGMs.find((user) => user.viewedScene === plan.sceneId);
            debug("GM handoff", { messageId: message.id, activeGMs: activeGMs.length, sameSceneGM: !!gm });
            if (!gm) throw new Error("Get 'Em! needs a GM viewing this scene to apply effects to allies you don't own.");
            allyCount = await gm.query(APPLY_QUERY, { messageId: message.id });
        }
        await message.setFlag(MODULE_ID, "applied", true);
        debug("Application completed", { messageId: message.id, allyCount });
        if (allyCount === 0) {
            ui.notifications.info("Get 'Em! applied to the envoy. No allied tokens with a matching SF2e alliance were within 60 feet.");
        } else if (allyCount > 0) {
            ui.notifications.info(`Get 'Em! applied to the envoy and ${allyCount} ${allyCount === 1 ? "ally" : "allies"}.`);
        }
    } catch (error) {
        debug("Application failed", { messageId: message.id, reason: error.message });
        ui.notifications.warn(error.message);
        console.warn(MODULE_ID, error);
    } finally {
        choosing.delete(message.id);
    }
}

function validateTokens(action, origin, target, user) {
    if (!origin?.actor || origin.actor.uuid !== action?.actor?.uuid ||
        !origin.actor.testUserPermission(user, "OWNER")) {
        throw new Error("Get 'Em! requires the envoy's token on the current scene.");
    }
    if (!target?.actor?.isEnemyOf(origin.actor) || target.document.parent !== origin.document.parent) {
        throw new Error("Get 'Em! requires a targeted enemy on the current scene.");
    }
    if (!(origin.distanceTo(target) <= RANGE)) {
        throw new Error("Get 'Em! requires a target within 60 feet of the envoy.");
    }
}

function resolveUse(message, user) {
    const action = getAction(message);
    const plan = message.getFlag(MODULE_ID, "plan");
    if (!action || message.author?.id !== user.id || typeof plan?.lead !== "boolean") {
        throw new Error("Get 'Em! request could not be verified.");
    }
    if (!canvas.ready || canvas.scene?.id !== plan.sceneId) {
        throw new Error("Open the scene where Get 'Em! was used and try again.");
    }
    const origin = canvas.tokens.get(plan.originId);
    const target = canvas.tokens.get(plan.targetId);
    validateTokens(action, origin, target, user);

    const recipients = new Map([[origin.actor.uuid, origin.actor]]);
    const audit = isDebugEnabled() ? [] : null;
    for (const token of canvas.tokens.placeables) {
        const actor = token.actor;
        const allied = !!actor?.isAllyOf(origin.actor);
        const acceptsEffects = !!actor?.allowedItemTypes.includes("effect");
        const distance = allied || audit ? origin.distanceTo(token) : null;
        const eligible = allied && acceptsEffects && distance <= RANGE;
        if (eligible) recipients.set(actor.uuid, actor);
        audit?.push({
            tokenId: token.id,
            actorUuid: actor?.uuid,
            alliance: actor?.alliance,
            distance: Number.isFinite(distance) ? distance : null,
            allied,
            acceptsEffects,
            eligible,
            ownedByInitiator: actor?.testUserPermission(user, "OWNER"),
        });
    }
    if (audit) debug("Ally scan", {
        messageId: message.id,
        sceneId: plan.sceneId,
        sceneTokenCount: canvas.scene.tokens.size,
        originId: origin.id,
        originAlliance: origin.actor.alliance,
        targetId: target.id,
        allyCount: recipients.size - 1,
        tokens: audit,
    });
    return { action, origin, target, lead: plan.lead, recipients: [...recipients.values()] };
}

function apply(message, user) {
    // Verify the caller even when there is already a request in flight.
    const context = resolveUse(message, user);
    if (message.getFlag(MODULE_ID, "applied")) return;
    const pending = applying.get(message.id);
    if (pending) return pending;
    const operation = createCopies(message.id, context).finally(() => applying.delete(message.id));
    applying.set(message.id, operation);
    return operation;
}

async function createCopies(messageId, { action, origin, target, lead, recipients }) {
    const template = await fromUuid(EFFECT_UUID);
    if (template?.type !== "effect") throw new Error("SF2e's Get 'Em! effect could not be found.");
    const source = template.toObject();
    delete source._id;
    source._stats = { compendiumSource: EFFECT_UUID };
    (source.flags ??= {})[MODULE_ID] = { messageId };
    source.system.context = {
        origin: {
            actor: origin.actor.uuid,
            token: origin.document.uuid,
            item: action.uuid,
            rollOptions: action.getOriginData().rollOptions,
        },
        target: { actor: target.actor.uuid, token: target.document.uuid },
        roll: null,
    };
    prepareRules(source.system.rules, messageId, target.document.uuid, lead);

    const results = await Promise.allSettled(recipients.map(async (actor) => {
        if (actor.itemTypes.effect.some((effect) => effect.getFlag(MODULE_ID, "messageId") === messageId)) return "already applied";
        const [effect] = await actor.createEmbeddedDocuments("Item", [foundry.utils.deepClone(source)]);
        if (!effect) throw new Error("The effect was not created.");
        return "created";
    }));
    if (isDebugEnabled()) debug("Effect delivery results", {
        messageId,
        recipients: results.map((result, index) => ({
            actorUuid: recipients[index].uuid,
            result: result.status === "fulfilled" ? result.value : result.reason?.message ?? String(result.reason),
        })),
    });
    const failed = results.filter((result) => result.status === "rejected");
    if (failed.length) {
        console.warn(MODULE_ID, failed);
        throw new Error(`Get 'Em! could not be applied to ${failed.length} recipient(s). Use Apply Effect to retry.`);
    }
    return recipients.length - 1;
}

function prepareRules(rules, messageId, targetUuid, lead) {
    const mark = rules.find((rule) => rule.key === "TokenMark" && rule.slug === "get-em");
    const choice = rules.find((rule) => rule.key === "ChoiceSet" && rule.rollOption === "get-em");
    const selection = lead ? "lead-by-example" : "not-lead-by-example";
    const selected = choice?.choices.find((entry) => entry.value === selection);
    if (!mark || !choice || !selected) throw new Error("SF2e's Get 'Em! effect has an unsupported rule setup.");

    // Keep simultaneous uses from sharing target marks, Lead by Example, or the initial Strike toggle.
    const scope = `get-em-${messageId.toLowerCase()}`;
    const options = new Map([
        ["target:mark:get-em", `target:mark:${scope}`],
        ["get-em:lead-by-example", `${scope}:lead-by-example`],
        ["get-em:lead-by-example-strike", `${scope}:lead-by-example-strike`],
    ]);
    mark.uuid = targetUuid;
    choice.selection = selection;
    choice.choices = [{ label: selected.label, value: selection }];
    choice.rollOption = scope;

    for (const rule of rules) {
        if (rule.slug === "get-em") rule.slug = scope;
        if (rule.slug === "get-em-lead-by-example") rule.slug = `${scope}-lead-by-example`;
        if (options.has(rule.option)) rule.option = options.get(rule.option);
        if (rule.predicate) rule.predicate = rule.predicate.map((term) => options.get(term) ?? term);
    }
}
