# EasyTaka API

Node + Express 5 + Mongoose 9 (MongoDB Atlas), with image uploads to Cloudinary.

## Run

```bash
npm install
cp .env.example .env      # fill in values (already filled locally)
npm run seed:admin        # creates the first admin from SEED_ADMIN_* in .env
npm run seed:superadmin   # superadmin@easytaka.com / password@1234 (override with SEED_SUPERADMIN_*)
npm run dev               # http://localhost:5000 (auto-restarts on change)
```

The client (`../client`, `pnpm dev` on port 3000) proxies `/api` to this server.

## Roles

| Role | How it's created | Can do |
|---|---|---|
| `promoter` | Self sign-up (`POST /api/auth/register`) | Use the app |
| `manager` | Admin assigns the role | Promoter list, review/verify controls |
| `admin` | `npm run seed:admin` or admin assigns | Everything: user creation, roles, activation, policy drawer |
| `superadmin` | `npm run seed:superadmin` or a super admin assigns | Everything an admin can (same app and admin menu), plus: the admin Overview is the team performance dashboard, and user management can **permanently** delete users and assign the super admin role. Admins cannot see, create or change super admins. |

## Endpoints (`/api`)

| Method | Path | Access |
|---|---|---|
| GET | `/health` | public |
| POST | `/auth/register` | public: multipart `fullName, email, mobile, password, avatar?` |
| POST | `/auth/login` | public: `{ identifier (email or mobile), password }` |
| POST | `/auth/logout` | any |
| GET | `/auth/me` | logged in |
| PATCH | `/auth/me` | logged in: multipart `fullName?, avatar?` |
| GET | `/users?role=&q=&page=&limit=` | manager (promoters only), admin (no super admins), superadmin (also `status=active\|inactive`) |
| POST | `/users` | admin, superadmin: `fullName, email, mobile, password, role` |
| PATCH | `/users/:id/role` | admin, superadmin: `{ role }` |
| PATCH | `/users/:id/status` | admin, superadmin: `{ isActive }` |
| GET | `/superadmin/performance?period=7d\|30d\|90d\|all` | superadmin: summary, daily trend, per-user performance |
| DELETE | `/superadmin/users/:id` | superadmin: hard delete of the user and everything they own |
| POST | `/uploads/image` | logged in: multipart `image, folder?` → `{ url, publicId }` |
| GET | `/chat/channels` | logged in: channels + your `unreadCount` |
| GET | `/chat/channels/:id/messages?before=&limit=` | logged in: page oldest→newest, `hasMore`, `pinned` |
| POST | `/chat/channels/:id/messages` | logged in: `{ text?, imageUrl?, replyToId?, clientId? }` (announcement channels: manager, admin) |
| POST | `/chat/channels/:id/read` | logged in: clears your unread badge |
| POST | `/chat/messages/:id/reactions` | logged in: `{ emoji }` toggles your reaction |
| PATCH | `/chat/messages/:id/pin` | manager, admin: `{ isPinned }` (one pin per channel) |
| GET | `/notifications?limit=` | logged in: your notifications + `unreadCount` |
| POST | `/notifications` | logged in: `{ type, title, message }` for yourself only |
| PATCH | `/notifications/read-all` | logged in |
| PATCH | `/notifications/:id/read` | logged in |

Auth uses a JWT in an httpOnly cookie (`et_token`). An `Authorization: Bearer <token>` header also works.
Images go to Cloudinary under `easytaka/<folder>`. Only images are accepted, up to 5 MB.

## Realtime (Socket.IO)

The same HTTP server serves Socket.IO at `/socket.io` (WebSocket, with long-polling fallback).
Sockets authenticate exactly like REST: the `et_token` cookie, or `auth: { token }` in the handshake.
Deactivated users are rejected and disconnected.

Writes go through REST; the server then broadcasts:

| Event (server → client) | Sent to | Payload |
|---|---|---|
| `chat:message` | all members | message (sender's copy also has `clientId`) |
| `chat:reaction` | all members | `{ messageId, channelId, reactions }` |
| `chat:pin` | all members | `{ channelId, pinned }` |
| `chat:typing` | all members except the typist | `{ channelId, isTyping, user }` |
| `chat:read` | your own sessions | `{ channelId }` |
| `notification:new` | the recipient's sessions | notification |
| `notification:read` | your own sessions | `{ all }` or `{ ids }` |
| `auth:changed` | the affected user | `{ reason: 'role' \| 'deactivated' }`; clients refetch `/auth/me` |

The client sends one event: `chat:typing { channelId, isTyping }`.
Default chat channels are created on startup when missing.
Behind a reverse proxy, forward WebSocket upgrades for `/socket.io` (e.g. nginx `proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade";`).
