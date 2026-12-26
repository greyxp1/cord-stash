/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 greyxp1
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import definePlugin from "@utils/types";

export default definePlugin({
    name: "FixSelectAll",
    description: "Stops Discord from opening the app directory when you press Ctrl+A in an activity.",
    authors: [{ name: "greyxp1", id: 1233920168196046892n }],
    patches: [
        {
            // Meant for Command+Control+A on macOS, which becomes Ctrl+A everywhere else.
            find: 'binds:["mod+ctrl+a"]',
            replacement: {
                match: /binds:\["mod\+ctrl\+a"\]/,
                replace: "binds:[]"
            }
        }
    ]
});
