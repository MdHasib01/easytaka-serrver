# EasyTaka API

Node + Express 5 + Mongoose 9 (MongoDB Atlas), with image uploads to Cloudinary.

## Run

```bash
npm install
cp .env.example .env      # fill in values (already filled locally)
npm run seed:admin        # creates the first admin from SEED_ADMIN_* in .env
npm run dev               # http://localhost:5000 (auto-restarts on change)
```

The client (`../client`, `pnpm dev` on port 3000) proxies `/api` to this server.

## Roles

| Role | How it's created | Can do |
|---|---|---|
| `promoter` | Self sign-up (`POST /api/auth/register`) | Use the app |
| `manager` | Admin assigns the role | Promoter list, review/verify controls |
| `admin` | `npm run seed:admin` or admin assigns | Everything: user creation, roles, activation, policy drawer |

## Endpoints (`/api`)

| Method | Path | Access |
|---|---|---|
| GET | `/health` | public |
| POST | `/auth/register` | public: multipart `fullName, email, mobile, password, avatar?` |
| POST | `/auth/login` | public: `{ identifier (email or mobile), password }` |
| POST | `/auth/logout` | any |
| GET | `/auth/me` | logged in |
| PATCH | `/auth/me` | logged in: multipart `fullName?, avatar?` |
| GET | `/users?role=&q=&page=&limit=` | manager (promoters only), admin |
| POST | `/users` | admin: `fullName, email, mobile, password, role` |
| PATCH | `/users/:id/role` | admin: `{ role }` |
| PATCH | `/users/:id/status` | admin: `{ isActive }` |
| POST | `/uploads/image` | logged in: multipart `image, folder?` → `{ url, publicId }` |

Auth uses a JWT in an httpOnly cookie (`et_token`). An `Authorization: Bearer <token>` header also works.
Images go to Cloudinary under `easytaka/<folder>`. Only images are accepted, up to 5 MB.
