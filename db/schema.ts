import {sqliteTable,text,integer,primaryKey,uniqueIndex} from 'drizzle-orm/sqlite-core';
export const pokerRooms=sqliteTable('poker_rooms',{code:text('code').primaryKey(),owner:text('owner').notNull(),payload:text('payload').notNull(),version:integer('version').notNull().default(0),updatedAt:integer('updated_at').notNull()});

export const pokerAiBudget=sqliteTable('poker_ai_budget',{id:text('id').primaryKey(),attempts:integer('attempts').notNull()});

export const pokerProfiles=sqliteTable('poker_profiles',{
 userId:text('user_id').primaryKey(),nickname:text('nickname').notNull(),preset:text('preset'),
 createdAt:integer('created_at').notNull(),updatedAt:integer('updated_at').notNull()
});
export const pokerBookmarks=sqliteTable('poker_bookmarks',{
 userId:text('user_id').notNull(),code:text('code').notNull(),hand:integer('hand').notNull(),
 note:text('note').notNull(),snapshot:text('snapshot').notNull(),updatedAt:integer('updated_at').notNull()
},t=>[primaryKey({columns:[t.userId,t.code,t.hand]})]);
export const pokerPublicChat=sqliteTable('poker_public_chat',{
 id:integer('id').primaryKey({autoIncrement:true}),
 userId:text('user_id').notNull(),requestId:text('request_id').notNull(),
 nickname:text('nickname').notNull(),body:text('body').notNull(),sentAt:integer('sent_at').notNull()
},t=>[uniqueIndex('poker_public_chat_request').on(t.userId,t.requestId)]);

export const pokerPresence=sqliteTable('poker_presence',{
 code:text('code').notNull(),userId:text('user_id').notNull(),seenAt:integer('seen_at').notNull(),autoHand:integer('auto_hand').notNull().default(0),
 standing:integer('standing').notNull().default(0),guestToken:text('guest_token')
},t=>[primaryKey({columns:[t.code,t.userId]})]);

export const pokerReports=sqliteTable('poker_reports',{
 userId:text('user_id').primaryKey(),requestId:text('request_id').notNull(),
 lockedUntil:integer('locked_until').notNull(),report:text('report')
});

// Private observations, pinned snapshots and legacy personal versions. No private cards.
export const pokerAgentBooks=sqliteTable('poker_agent_books',{
 userId:text('user_id').primaryKey(),revision:integer('revision').notNull(),data:text('data').notNull()
});

// One persistent player per style. Only the bot's own aggregate street counts,
// validated settings and a short-lived training claim belong here.
export const pokerAgentRoster=sqliteTable('poker_agent_roster',{
 style:text('style').primaryKey(),policy:text('policy').notNull(),
 hands:integer('hands').notNull().default(0),
 preflop:integer('preflop').notNull().default(0),flop:integer('flop').notNull().default(0),
 turn:integer('turn').notNull().default(0),river:integer('river').notNull().default(0),
 through:integer('through').notNull().default(0),
 lease:text('lease'),leaseUntil:integer('lease_until').notNull().default(0),
 manualAt:integer('manual_at').notNull().default(0)
});

// A strategy belongs to one of the eight permanent players, never to a user.
// Per-mode counters, history and leases cannot overwrite another mode.
export const pokerAgentTracks=sqliteTable('poker_agent_tracks',{
 style:text('style').notNull().references(()=>pokerAgentRoster.style),mode:text('mode').notNull(),
 policy:text('policy').notNull(),hands:integer('hands').notNull().default(0),
 preflop:integer('preflop').notNull().default(0),flop:integer('flop').notNull().default(0),
 turn:integer('turn').notNull().default(0),river:integer('river').notNull().default(0),
 through:integer('through').notNull().default(0),
 lease:text('lease'),leaseUntil:integer('lease_until').notNull().default(0),
 manualAt:integer('manual_at').notNull().default(0)
},t=>[primaryKey({columns:[t.style,t.mode]})]);

// Replaceable per-room snapshots. No names, cards, action logs or chat.
export const pokerRoomScores=sqliteTable('poker_room_scores',{
 code:text('code').primaryKey(),through:integer('through').notNull(),entries:text('entries').notNull()
});
