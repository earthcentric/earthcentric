import {ClerkProvider} from "@clerk/nextjs";
import type { Metadata } from "next";
import "./globals.css";
import { AuthProvider } from "@/context/AuthContext";
import { CartProvider } from "@/context/CartContext";
import { WishlistProvider } from "@/context/WishlistContext";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { Toaster } from "sonner";
import SmoothScroll from "@/components/SmoothScroll";
import ChatbotWidget from "@/components/ChatbotWidget";

export const metadata: Metadata = {
  title: "EarthCentric | Premium Sustainable Marketplace",
  description:
    "Connecting conscious buyers with verified sustainable businesses, manufacturers, and eco-friendly brands. Carbon-neutral shopping.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const publishableKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY || "";
  const isProdClerkKey = publishableKey.startsWith("pk_live_");
  const clerkProxyUrl =
    process.env.NEXT_PUBLIC_CLERK_PROXY_URL || (isProdClerkKey ? "/__clerk" : undefined);

  return (
    <html lang="en" className="h-full antialiased overflow-x-hidden" suppressHydrationWarning>
      <body className="min-h-full flex flex-col bg-background text-foreground max-w-full overflow-x-hidden" suppressHydrationWarning>
        <ClerkProvider proxyUrl={clerkProxyUrl}>
          <AuthProvider>
          <CartProvider>
          <WishlistProvider>
          <SmoothScroll>
          <Navbar />
          <main className="flex-1 flex flex-col w-full max-w-full overflow-x-hidden">{children}</main>
          <Footer />
          <Toaster position="bottom-right" richColors />
          <ChatbotWidget />
          </SmoothScroll>
          </WishlistProvider>
          </CartProvider>
          </AuthProvider>
        </ClerkProvider>
      </body>
    </html>
  );
}