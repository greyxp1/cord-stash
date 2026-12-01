import "./style.css";

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { definePluginSettings } from "@api/Settings";
import { DeleteIcon } from "@components/Icons";
import definePlugin, { OptionType } from "@utils/types";
import type { Channel } from "@vencord/discord-types";
import { findComponentByCodeLazy } from "@webpack";
import { ChannelStore, Constants, IconUtils, Menu, Popout, React, RestAPI, SelectedChannelStore, Tooltip } from "@webpack/common";

type EmojiRule = "users" | "channels";
type Rules = {
    ignored: Record<string, true>;
    users: Record<string, string[]>;
    channels: Record<string, string[]>;
};

const settings = definePluginSettings({
    ignoreBots: { type: OptionType.BOOLEAN, description: "Ignore bot messages in channel rules", default: true },
    rules: {
        type: OptionType.CUSTOM,
        description: "Internal storage",
        default: { ignored: {}, users: {}, channels: {} } as Rules,
        hidden: true
    }
});

function cloneRules(): Rules {
    return JSON.parse(JSON.stringify(settings.store.rules));
}

function setEmojis(rule: EmojiRule, id: string, emojis: string[]): void {
    const rules = cloneRules();
    const values = rules[rule];
    if (emojis.length) values[id] = emojis;
    else delete values[id];
    settings.store.rules = rules;
}

function setUserIgnored(userId: string, ignored: boolean): void {
    const rules = cloneRules();
    const users = rules.ignored;
    if (ignored) users[userId] = true;
    else delete users[userId];
    settings.store.rules = rules;
}

let generation = 0;

function getReactionEmojis(authorId: string, channelId: string, isBot: boolean): string[] | undefined {
    const { users, channels, ignored } = settings.store.rules;
    const user = users[authorId];
    const channel = ignored[authorId] || isBot && settings.store.ignoreBots ? undefined : channels[channelId];
    if (!user?.length) return channel;
    if (!channel?.length) return user;
    return [...new Set([...user, ...channel])];
}

async function addReactions(channelId: string, messageId: string, authorId: string, isBot: boolean): Promise<void> {
    const batch = generation;
    const emojis = getReactionEmojis(authorId, channelId, isBot) ?? [];
    for (const emoji of emojis) {
        if (batch !== generation) return;
        if (!getReactionEmojis(authorId, channelId, isBot)?.includes(emoji)) continue;
        try {
            await RestAPI.put({
                url: Constants.Endpoints.REACTION(channelId, messageId, emoji, "@me"),
                retries: 2
            });
        } catch (error) { console.error("[AutoReact] Failed to add reaction", error); }
    }
}

type EmojiPayload = { id?: string | null; name?: string | null; optionallyDiverseSequence?: string; };
type EmojiPickerProps = {
    channel?: Channel | null;
    closePopout(): void;
    onSelectEmoji(selection: { emoji: EmojiPayload | null; willClose: boolean; }): void;
};
type NativeEmojiButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
    active?: boolean;
};

const EmojiPicker = findComponentByCodeLazy<EmojiPickerProps>("showAddEmojiButton:", "pickerIntention:", "messageId:");
const NativeEmojiButton = findComponentByCodeLazy<NativeEmojiButtonProps>("canShowNUXPremiumTooltip", "TRIAL_NUX_EMOJI_BUTTON");

function ContextPickerButton({ onSelect, channelId, targetRef, tooltip }: {
    onSelect(emoji: string): void;
    channelId?: string;
    targetRef: React.RefObject<HTMLElement | null>;
    tooltip: string;
}) {
    const [show, setShow] = React.useState(false);
    const popoutRef = React.useRef<HTMLDivElement>(null);
    const closeRef = React.useRef<(() => void) | null>(null);
    const channel = ChannelStore.getChannel(channelId ?? SelectedChannelStore.getChannelId());

    function dismiss(): void {
        closeRef.current?.();
        setShow(false);
    }

    React.useEffect(() => {
        if (!show) return;

        function onPointerDown(event: PointerEvent): void {
            const target = event.target;
            if (!(target instanceof Element)
                || target.closest(".auto-react-menu-picker")
                || popoutRef.current?.contains(target)) return;
            dismiss();
        }

        document.addEventListener("pointerdown", onPointerDown, true);
        return () => document.removeEventListener("pointerdown", onPointerDown, true);
    }, [show]);

    return (
        <Popout
            position="right"
            align="center"
            animation={Popout.Animation.NONE}
            autoInvert
            nudgeAlignIntoViewport
            spacing={0}
            shouldShow={show}
            onRequestOpen={() => setShow(true)}
            onRequestClose={() => setShow(false)}
            targetElementRef={targetRef}
            renderPopout={({ closePopout }) => <div ref={node => {
                popoutRef.current = node;
                closeRef.current = node ? closePopout : null;
            }} className="auto-react-layer-content">
                <EmojiPicker channel={channel} closePopout={dismiss} onSelectEmoji={({ emoji }) => {
                    const value = emoji?.id && emoji.name
                        ? `${emoji.name}:${emoji.id}`
                        : emoji?.optionallyDiverseSequence;
                    dismiss();
                    if (value) onSelect(value);
                }} />
            </div>}
        >
            {(props, { isShown }) => <Tooltip text={tooltip} position="top" delay={750} hideOnClick tooltipClassName="auto-react-layer-content">
                {tooltipProps => <NativeEmojiButton
                    {...props}
                    {...tooltipProps}
                    active={isShown}
                    aria-label={tooltip}
                    className="auto-react-menu-picker"
                    onClick={() => show ? dismiss() : setShow(true)}
                />}
            </Tooltip>}
        </Popout>
    );
}

function EmojiPreview({ emoji }: { emoji: string; }) {
    const custom = /^(.+):(\d+)$/.exec(emoji);
    return custom
        ? <img src={IconUtils.getEmojiURL({ id: custom[2], animated: false, size: 32 })} alt={custom[1]} />
        : <span>{emoji}</span>;
}

function ContextEmojiRow({ rule, id }: { rule: EmojiRule; id: string; }) {
    const { rules } = settings.use(["rules"]);
    const emojis = rules[rule][id] ?? [];
    const isUser = rule === "users";
    const ignored = !!rules.ignored[id];
    const rowRef = React.useRef<HTMLSpanElement>(null);
    const toggleLabel = `${ignored ? "Enable" : "Disable"} channel reactions for this user`;

    function update(emojis: string[]): void {
        setEmojis(rule, id, emojis);
    }

    return (
        <span ref={rowRef} className="auto-react-menu-row" onClick={event => {
            event.preventDefault();
            event.stopPropagation();
        }}>
            <span>{isUser ? "Auto React" : "Channel Auto React"}</span>
            <span className="auto-react-menu-emojis">
                {emojis.map(emoji => (
                    <button key={emoji} type="button" className="auto-react-menu-emoji" aria-label={`Remove ${emoji}`}
                        onClick={() => update(emojis.filter(value => value !== emoji))}>
                        <span className="auto-react-menu-emoji-preview"><EmojiPreview emoji={emoji} /></span>
                        <DeleteIcon className="auto-react-menu-emoji-remove" />
                    </button>
                ))}
                <ContextPickerButton
                    channelId={isUser ? undefined : id}
                    targetRef={rowRef}
                    tooltip={`Add ${isUser ? "user" : "channel"} reaction`}
                    onSelect={emoji => !emojis.includes(emoji) && update([...emojis, emoji])}
                />
                {isUser && <Tooltip text={toggleLabel} position="right" delay={750} hideOnClick tooltipClassName="auto-react-layer-content">
                    {({ onMouseEnter, onMouseLeave }) => <button
                        type="button"
                        className={`auto-react-channel-toggle${ignored ? " auto-react-channel-toggle-ignored" : ""}`}
                        aria-label={toggleLabel}
                        aria-pressed={ignored}
                        onMouseEnter={onMouseEnter}
                        onMouseLeave={onMouseLeave}
                        onClick={() => setUserIgnored(id, !ignored)}
                    ><span aria-hidden="true">#</span></button>}
                </Tooltip>}
            </span>
        </span>
    );
}

function ruleMenu(rule: EmojiRule, id: string) {
    return (
        <Menu.MenuGroup>
            <Menu.MenuItem id={rule === "users" ? "auto-react-user-emojis" : "auto-react-channel-emojis"}
                label={<ContextEmojiRow rule={rule} id={id} />} />
        </Menu.MenuGroup>
    );
}

const channelContextMenu: NavContextMenuPatchCallback = (children, { channel }) => {
    if (channel?.id) children.push(ruleMenu("channels", channel.id));
};

export default definePlugin({
    name: "AutoReact",
    description: "Automatically react to messages using configurable user and channel rules.",
    authors: [{ name: "greyxp1", id: 1233920168196046892n }],
    settings,
    stop() {
        generation++;
    },
    flux: {
        MESSAGE_CREATE({ message, channelId, optimistic }) {
            const authorId = message?.author?.id;
            if (optimistic || !authorId || !message.id) return;
            void addReactions(channelId, message.id, authorId, !!message.author.bot);
        }
    },
    contextMenus: {
        "channel-context": channelContextMenu,
        "gdm-context": channelContextMenu,
        "user-context": (children, { user, channel }) => {
            if (!user?.id) return;
            children.push(ruleMenu("users", user.id));
            if (channel?.isDM()) channelContextMenu(children, { channel });
        }
    }
});
