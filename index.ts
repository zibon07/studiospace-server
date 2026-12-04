import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { betterAuth } from "better-auth";
import { toNodeHandler } from "better-auth/node";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { MongoClient, ObjectId, type Sort } from "mongodb";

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

async function run() {
    await client.connect();
    const studios = db.collection("studios");
    const bookings = db.collection("bookings");

    const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    // LIST: filters, search, sort, limit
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

    // MY LISTINGS (JWT will replace the email query later)
    app.get("/api/my-studios", async (req, res) => {
        const email = req.query.email;
        if (typeof email !== "string" || !email) {
            return res.status(400).send({ message: "Email is required" });
        }
        res.send(await studios.find({ ownerEmail: email }).sort({ createdAt: -1 }).toArray());
    });

    // GET ONE
    app.get("/api/studios/:id", async (req, res) => {
        const { id } = req.params;
        if (!ObjectId.isValid(id)) {
            return res.status(400).send({ message: "Invalid studio id" });
        }
        const studio = await studios.findOne({ _id: new ObjectId(id) });
        if (!studio) return res.status(404).send({ message: "Studio not found" });
        res.send(studio);
    });

    // CREATE
    app.post("/api/studios", async (req, res) => {
        const b = req.body;
        if (!b.title || !b.category || !b.location || !b.image || !b.overview || !b.ownerEmail) {
            return res.status(400).send({ message: "Please fill in all required fields" });
        }
        if (!(Number(b.hourlyRate) > 0) || !(Number(b.maxCapacity) > 0)) {
            return res.status(400).send({ message: "Hourly rate and capacity must be greater than 0" });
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
            ownerName: b.ownerName,
            ownerEmail: b.ownerEmail,
            rating: 0,
            reviews: [],
            createdAt: new Date(),
        };
        const result = await studios.insertOne(studio);
        res.status(201).send({ message: "Studio added", insertedId: result.insertedId });
    });

    // UPDATE
    app.put("/api/studios/:id", async (req, res) => {
        const { id } = req.params;
        if (!ObjectId.isValid(id)) {
            return res.status(400).send({ message: "Invalid studio id" });
        }
        const b = req.body;
        const update = {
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
        };
        const result = await studios.updateOne({ _id: new ObjectId(id) }, { $set: update });
        if (result.matchedCount === 0) {
            return res.status(404).send({ message: "Studio not found" });
        }
        res.send({ message: "Studio updated" });
    });

    // DELETE
    app.delete("/api/studios/:id", async (req, res) => {
        const { id } = req.params;
        if (!ObjectId.isValid(id)) {
            return res.status(400).send({ message: "Invalid studio id" });
        }
        const result = await studios.deleteOne({ _id: new ObjectId(id) });
        if (result.deletedCount === 0) {
            return res.status(404).send({ message: "Studio not found" });
        }
        res.send({ message: "Studio deleted" });
    });

    // Fallback error handler (keeps the server from leaking stack traces)
    app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
        console.error(err);
        res.status(500).send({ message: "Server error" });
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

    // CREATE a booking request
    app.post("/api/bookings", async (req, res) => {
        const { studioId, date, startTime, endTime, userName, userEmail } = req.body;

        if (!studioId || !date || !startTime || !endTime || !userEmail) {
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
            return res
                .status(400)
                .send({ message: "Minimum booking is 1 hour and the end time must be after the start time" });
        }

        const studio = await studios.findOne({ _id: new ObjectId(studioId) });
        if (!studio) return res.status(404).send({ message: "Studio not found" });
        if (studio.ownerEmail === userEmail) {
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
            userName,
            userEmail,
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

    // MY BOOKINGS (as a guest)
    app.get("/api/my-bookings", async (req, res) => {
        const email = req.query.email;
        if (typeof email !== "string" || !email) {
            return res.status(400).send({ message: "Email is required" });
        }
        res.send(await bookings.find({ userEmail: email }).sort({ createdAt: -1 }).toArray());
    });

    // BOOKING REQUESTS (as a host)
    app.get("/api/host-bookings", async (req, res) => {
        const email = req.query.email;
        if (typeof email !== "string" || !email) {
            return res.status(400).send({ message: "Email is required" });
        }
        res.send(
            await bookings.find({ studioOwnerEmail: email }).sort({ createdAt: -1 }).toArray()
        );
    });

    // CANCEL (guest cancels their own Pending booking)
    app.patch("/api/bookings/:id/cancel", async (req, res) => {
        const { id } = req.params;
        const { email } = req.body;
        if (!ObjectId.isValid(id)) {
            return res.status(400).send({ message: "Invalid booking id" });
        }
        const result = await bookings.updateOne(
            { _id: new ObjectId(id), userEmail: email, status: "Pending" },
            { $set: { status: "Cancelled", updatedAt: new Date() } }
        );
        if (result.matchedCount === 0) {
            return res
                .status(400)
                .send({ message: "Only your own pending bookings can be cancelled" });
        }
        res.send({ message: "Booking cancelled" });
    });

    // HOST changes the status: Confirm, Complete or Cancel
    app.patch("/api/bookings/:id/status", async (req, res) => {
        const { id } = req.params;
        const { status, email } = req.body;
        if (!ObjectId.isValid(id)) {
            return res.status(400).send({ message: "Invalid booking id" });
        }

        const booking = await bookings.findOne({
            _id: new ObjectId(id),
            studioOwnerEmail: email,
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

        await bookings.updateOne({ _id: booking._id }, { $set: { status, updatedAt: new Date() } });
        res.send({ message: `Booking ${status.toLowerCase()}` });
    });

    console.log("MongoDB connected");
}
run().catch(console.error);

app.listen(process.env.PORT || 5000, () => {
    console.log(`Server running on port ${process.env.PORT || 5000}`);
});