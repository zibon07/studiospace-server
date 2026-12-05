import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";
import { MongoClient, ObjectId, type Sort } from "mongodb";
import { betterAuth } from "better-auth";
import { toNodeHandler, fromNodeHeaders } from "better-auth/node";
import { mongodbAdapter } from "@better-auth/mongo-adapter";

// lets us use req.user in TypeScript
declare global {
    namespace Express {
        interface Request {
            user?: { email: string; name: string };
        }
    }
}

const app = express();
const client = new MongoClient(process.env.MONGODB_URI!);
const db = client.db("studiospace");

export const auth = betterAuth({
    database: mongodbAdapter(db, { client }),
    baseURL: process.env.BETTER_AUTH_URL,
    secret: process.env.BETTER_AUTH_SECRET,
    trustedOrigins: [process.env.CLIENT_URL!],
    emailAndPassword: { enabled: true, minPasswordLength: 6, autoSignIn: false },
    socialProviders: {
        google: {
            clientId: process.env.GOOGLE_CLIENT_ID!,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
        },
    },
});

app.use(cors({ origin: process.env.CLIENT_URL, credentials: true }));

// Must come BEFORE express.json()
app.all("/api/auth/*splat", toNodeHandler(auth));

app.use(express.json());
app.use(cookieParser());

app.get("/", (_req, res) => res.send("StudioSpace API running"));

// ---------- JWT (Challenge 1) ----------
const JWT_COOKIE = "token";
const cookieOptions = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
};

// Issue a JWT cookie, but only to someone with a valid Better Auth session
app.post("/api/jwt", async (req, res) => {
    const session = await auth.api.getSession({
        headers: fromNodeHeaders(req.headers),
    });
    if (!session) return res.status(401).send({ message: "Please log in first" });

    const token = jwt.sign(
        { email: session.user.email, name: session.user.name },
        process.env.JWT_SECRET!,
        { expiresIn: "1h" }
    );
    res.cookie(JWT_COOKIE, token, { ...cookieOptions, maxAge: 60 * 60 * 1000 });
    res.send({ message: "Token issued" });
});

app.post("/api/jwt/logout", (_req, res) => {
    res.clearCookie(JWT_COOKIE, cookieOptions);
    res.send({ message: "Logged out" });
});

// Reads the cookie, verifies the signature and sets req.user
const verifyToken: express.RequestHandler = (req, res, next) => {
    const token = req.cookies?.[JWT_COOKIE];
    if (!token) {
        return res.status(401).send({ message: "Unauthorized: please log in" });
    }
    try {
        const payload = jwt.verify(token, process.env.JWT_SECRET!) as {
            email: string;
            name: string;
        };
        req.user = { email: payload.email, name: payload.name };
        next();
    } catch {
        res.status(401).send({ message: "Session expired. Please log in again" });
    }
};

async function run() {
    await client.connect();
    const studios = db.collection("studios");
    const bookings = db.collection("bookings");

    const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    // ---------- STUDIOS ----------

    // LIST (public): filters, search, sort, limit
    app.get("/api/studios", async (req, res) => {
        const { category, search, sort, limit } = req.query;
        const filter: Record<string, unknown> = {};

        if (typeof category === "string" && category) filter.category = category;
        if (typeof search === "string" && search.trim()) {
            const regex = { $regex: escapeRegex(search.trim()), $options: "i" };
            filter.$or = [{ title: regex }, { location: regex }];
        }

        const newestSort: Sort = { createdAt: -1 };
        const sortMap: Record<string, Sort> = {
            newest: newestSort,
            "price-low": { hourlyRate: 1 },
            "price-high": { hourlyRate: -1 },
            rating: { rating: -1 },
        };
        const sortBy = sortMap[typeof sort === "string" ? sort : "newest"] ?? newestSort;

        let cursor = studios.find(filter).sort(sortBy);
        const n = Number(limit);
        if (n > 0) cursor = cursor.limit(n);

        res.send(await cursor.toArray());
    });

    // MY LISTINGS (protected): owner comes from the token
    app.get("/api/my-studios", verifyToken, async (req, res) => {
        res.send(
            await studios
                .find({ ownerEmail: req.user!.email })
                .sort({ createdAt: -1 })
                .toArray()
        );
    });

    // GET ONE (public)
    app.get("/api/studios/:id", async (req, res) => {
        const { id } = req.params;
        if (typeof id !== "string" || !ObjectId.isValid(id)) {
            return res.status(400).send({ message: "Invalid studio id" });
        }
        const studio = await studios.findOne({ _id: new ObjectId(id) });
        if (!studio) return res.status(404).send({ message: "Studio not found" });
        res.send(studio);
    });

    // CREATE (protected)
    app.post("/api/studios", verifyToken, async (req, res) => {
        const b = req.body ?? {};
        if (!b.title || !b.category || !b.location || !b.image || !b.overview) {
            return res.status(400).send({ message: "Please fill in all required fields" });
        }
        if (!(Number(b.hourlyRate) > 0) || !(Number(b.maxCapacity) > 0)) {
            return res
                .status(400)
                .send({ message: "Hourly rate and capacity must be greater than 0" });
        }

        const studio = {
            title: b.title,
            category: b.category,
            hourlyRate: Number(b.hourlyRate),
            securityDeposit: Number(b.securityDeposit) || 0,
            maxCapacity: Number(b.maxCapacity),
            location: b.location,
            image: b.image,
            amenities: Array.isArray(b.amenities) ? b.amenities : [],
            overview: b.overview,
            ownerName: req.user!.name, // from the token, never from the body
            ownerEmail: req.user!.email,
            rating: 0,
            reviews: [],
            createdAt: new Date(),
        };
        const result = await studios.insertOne(studio);
        res.status(201).send({ message: "Studio added", insertedId: result.insertedId });
    });

    // UPDATE (protected + ownership)
    app.put("/api/studios/:id", verifyToken, async (req, res) => {
        const { id } = req.params;
        if (typeof id !== "string" || !ObjectId.isValid(id)) {
            return res.status(400).send({ message: "Invalid studio id" });
        }
        const studio = await studios.findOne({ _id: new ObjectId(id) });
        if (!studio) return res.status(404).send({ message: "Studio not found" });
        if (studio.ownerEmail !== req.user!.email) {
            return res
                .status(403)
                .send({ message: "Forbidden: you can only edit your own studios" });
        }

        const b = req.body ?? {};
        await studios.updateOne(
            { _id: studio._id },
            {
                $set: {
                    title: b.title,
                    category: b.category,
                    hourlyRate: Number(b.hourlyRate),
                    securityDeposit: Number(b.securityDeposit) || 0,
                    maxCapacity: Number(b.maxCapacity),
                    location: b.location,
                    image: b.image,
                    amenities: Array.isArray(b.amenities) ? b.amenities : [],
                    overview: b.overview,
                    updatedAt: new Date(),
                },
            }
        );
        res.send({ message: "Studio updated" });
    });

    // DELETE (protected + ownership)
    app.delete("/api/studios/:id", verifyToken, async (req, res) => {
        const { id } = req.params;
        if (typeof id !== "string" || !ObjectId.isValid(id)) {
            return res.status(400).send({ message: "Invalid studio id" });
        }
        const studio = await studios.findOne({ _id: new ObjectId(id) });
        if (!studio) return res.status(404).send({ message: "Studio not found" });
        if (studio.ownerEmail !== req.user!.email) {
            return res
                .status(403)
                .send({ message: "Forbidden: you can only delete your own studios" });
        }

        await studios.deleteOne({ _id: studio._id });
        res.send({ message: "Studio deleted" });
    });

    // ---------- BOOKINGS ----------
    const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
    const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

    // Challenge 2: is there a Confirmed booking overlapping this slot?
    const findClash = (
        studioId: ObjectId,
        date: string,
        startTime: string,
        endTime: string,
        excludeId?: ObjectId
    ) =>
        bookings.findOne({
            studioId,
            date,
            status: "Confirmed",
            startTime: { $lt: endTime },
            endTime: { $gt: startTime },
            ...(excludeId ? { _id: { $ne: excludeId } } : {}),
        });

    // CREATE a booking request (protected)
    app.post("/api/bookings", verifyToken, async (req, res) => {
        const { studioId, date, startTime, endTime } = req.body ?? {};

        if (!studioId || !date || !startTime || !endTime) {
            return res.status(400).send({ message: "Please fill in all booking details" });
        }
        if (!ObjectId.isValid(studioId)) {
            return res.status(400).send({ message: "Invalid studio id" });
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !TIME.test(startTime) || !TIME.test(endTime)) {
            return res.status(400).send({ message: "Invalid date or time" });
        }
        if (date < new Date().toISOString().slice(0, 10)) {
            return res.status(400).send({ message: "Please choose today or a future date" });
        }
        const minutes = toMin(endTime) - toMin(startTime);
        if (minutes < 60) {
            return res.status(400).send({
                message: "Minimum booking is 1 hour and the end time must be after the start time",
            });
        }

        const studio = await studios.findOne({ _id: new ObjectId(studioId) });
        if (!studio) return res.status(404).send({ message: "Studio not found" });
        if (studio.ownerEmail === req.user!.email) {
            return res.status(400).send({ message: "You can't book your own studio" });
        }

        const clash = await findClash(studio._id, date, startTime, endTime);
        if (clash) {
            return res.status(409).send({
                message: `This studio is already booked from ${clash.startTime} to ${clash.endTime} on that date. Please choose a different time.`,
            });
        }

        const hours = minutes / 60;
        const booking = {
            studioId: studio._id,
            studioTitle: studio.title,
            studioImage: studio.image,
            studioOwnerEmail: studio.ownerEmail,
            userName: req.user!.name, // from the token
            userEmail: req.user!.email,
            date,
            startTime,
            endTime,
            hours,
            hourlyRate: studio.hourlyRate,
            totalPrice: hours * studio.hourlyRate,
            securityDeposit: studio.securityDeposit,
            status: "Pending",
            createdAt: new Date(),
        };
        const result = await bookings.insertOne(booking);
        res.status(201).send({ message: "Booking request sent", insertedId: result.insertedId });
    });

    // MY BOOKINGS as a guest (protected)
    app.get("/api/my-bookings", verifyToken, async (req, res) => {
        res.send(
            await bookings
                .find({ userEmail: req.user!.email })
                .sort({ createdAt: -1 })
                .toArray()
        );
    });

    // BOOKING REQUESTS as a host (protected)
    app.get("/api/host-bookings", verifyToken, async (req, res) => {
        res.send(
            await bookings
                .find({ studioOwnerEmail: req.user!.email })
                .sort({ createdAt: -1 })
                .toArray()
        );
    });

    // CANCEL: a guest cancels their own Pending booking (protected)
    app.patch("/api/bookings/:id/cancel", verifyToken, async (req, res) => {
        const { id } = req.params;
        if (typeof id !== "string" || !ObjectId.isValid(id)) {
            return res.status(400).send({ message: "Invalid booking id" });
        }
        const result = await bookings.updateOne(
            { _id: new ObjectId(id), userEmail: req.user!.email, status: "Pending" },
            { $set: { status: "Cancelled", updatedAt: new Date() } }
        );
        if (result.matchedCount === 0) {
            return res
                .status(400)
                .send({ message: "Only your own pending bookings can be cancelled" });
        }
        res.send({ message: "Booking cancelled" });
    });

    // HOST changes the status: Confirm, Complete or Cancel (protected)
    app.patch("/api/bookings/:id/status", verifyToken, async (req, res) => {
        const { id } = req.params;
        const status = req.body?.status;
        if (typeof id !== "string" || !ObjectId.isValid(id)) {
            return res.status(400).send({ message: "Invalid booking id" });
        }

        const booking = await bookings.findOne({
            _id: new ObjectId(id),
            studioOwnerEmail: req.user!.email,
        });
        if (!booking) return res.status(404).send({ message: "Booking not found" });

        const allowed: Record<string, string[]> = {
            Pending: ["Confirmed", "Cancelled"],
            Confirmed: ["Completed", "Cancelled"],
        };
        if (!(allowed[booking.status] ?? []).includes(status)) {
            return res
                .status(400)
                .send({ message: `A ${booking.status} booking can't be changed to ${status}` });
        }

        if (status === "Confirmed") {
            const clash = await findClash(
                booking.studioId,
                booking.date,
                booking.startTime,
                booking.endTime,
                booking._id
            );
            if (clash) {
                return res.status(409).send({
                    message: "Another confirmed booking already uses this time slot",
                });
            }
        }

        await bookings.updateOne(
            { _id: booking._id },
            { $set: { status, updatedAt: new Date() } }
        );
        res.send({ message: `Booking ${status.toLowerCase()}` });
    });

    // Fallback error handler (keeps the server from leaking stack traces)
    app.use(
        (err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
            console.error(err);
            res.status(500).send({ message: "Server error" });
        }
    );

    console.log("MongoDB connected");
}
run().catch(console.error);

app.listen(process.env.PORT || 5000, () => {
    console.log(`Server running on port ${process.env.PORT || 5000}`);
});