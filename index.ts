import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { MongoClient } from "mongodb";
import { betterAuth } from "better-auth";
import { toNodeHandler } from "better-auth/node";
import { mongodbAdapter } from "@better-auth/mongo-adapter";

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

    // all API routes go here, inside run()

    console.log("MongoDB connected");
}
run().catch(console.error);

app.listen(process.env.PORT || 5000, () => {
    console.log(`Server running on port ${process.env.PORT || 5000}`);
});