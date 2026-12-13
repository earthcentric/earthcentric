import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { verifyEarthcentricSession } from "@/lib/session-token";

export default clerkMiddleware(async (auth, request) => {
  const { pathname, search } = request.nextUrl;
  const fullPath = `${pathname}${search}`;

  // 1. Static and system assets - always public
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/api/webhooks") ||
    pathname.startsWith("/api/location") ||
    pathname === "/favicon.ico" ||
    pathname.match(/\.(png|jpg|jpeg|gif|svg|ico|webp|css|js|map|txt|json)$/)
  ) {
    return NextResponse.next();
  }

  // 2. Public information routes that never require authentication
  const isPublicRoute =
    pathname === "/" ||
    pathname === "/about" ||
    pathname === "/contact" ||
    pathname === "/privacy" ||
    pathname === "/terms" ||
    pathname === "/blog" ||
    pathname.startsWith("/blog/") ||
    pathname === "/verified-sellers" ||
    pathname.startsWith("/verified-sellers/") ||
    pathname.startsWith("/auth/") ||
    pathname.startsWith("/sign-in") ||
    pathname.startsWith("/sign-up") ||
    pathname.startsWith("/sso-callback");

  // Protected route definitions
  const isMarketplaceRoute =
    pathname === "/marketplace" || pathname.startsWith("/marketplace/");
  const isProductDetailRoute =
    pathname.startsWith("/product/") || pathname.startsWith("/products/");
  const isCartRoute = pathname === "/cart" || pathname.startsWith("/cart/");
  const isCheckoutRoute =
    pathname === "/checkout" || pathname.startsWith("/checkout/");
  const isOrdersRoute = pathname === "/orders" || pathname.startsWith("/orders/");
  const isWishlistRoute =
    pathname === "/wishlist" || pathname.startsWith("/wishlist/");
  const isAccountRoute =
    (pathname === "/account" || pathname.startsWith("/account/")) &&
    request.nextUrl.searchParams.get("tab") !== "seller";
  const isAdminRoute = pathname.startsWith("/admin");
  const isSellerRoute = pathname.startsWith("/seller");
  const isWorkerRoute = pathname.startsWith("/worker");

  // Combined buyer-protected routes
  const isBuyerProtectedRoute =
    isMarketplaceRoute ||
    isProductDetailRoute ||
    isCartRoute ||
    isCheckoutRoute ||
    isOrdersRoute ||
    isWishlistRoute ||
    isAccountRoute;

  // 3. Inspect sessions and Clerk identity
  const sessionCookie = request.cookies.get("earthcentric_session")?.value;
  const session = sessionCookie
    ? await verifyEarthcentricSession(sessionCookie)
    : null;

  const clerkAuth = await auth();
  const isClerkAuthenticated = !!clerkAuth?.userId;
  const isAuthenticated = isClerkAuthenticated || !!session?.id;

  // 3.5 Handle Worker routes — must come before seller/admin checks
  if (isWorkerRoute) {
    if (!isAuthenticated || (session?.role !== "WORKER" && session?.role !== "ADMIN")) {
      const loginUrl = new URL("/auth/buyer-login", request.url);
      loginUrl.searchParams.set("redirect_url", fullPath);
      return NextResponse.redirect(loginUrl);
    }

    return NextResponse.next();
  }

  // 4. Handle Seller routes
  if (isSellerRoute) {
    if (!isAuthenticated || (session?.role !== "SELLER" && session?.role !== "ADMIN")) {
      const loginUrl = new URL("/auth/buyer-login", request.url);
      loginUrl.searchParams.set("redirect_url", fullPath);
      return NextResponse.redirect(loginUrl);
    }

    // Seller must complete mobile and OTP verification (Admin exempt)
    if (session?.role === "SELLER" && (!session?.buyerOnboardingCompleted || !session?.mobileNumberSubmitted)) {
      const loginUrl = new URL("/auth/buyer-login", request.url);
      loginUrl.searchParams.set("redirect_url", fullPath);
      return NextResponse.redirect(loginUrl);
    }

    const isVerificationRoute = pathname === "/seller/verification";
    const isApprovedSeller =
      session?.role === "ADMIN" ||
      (session?.role === "SELLER" && session?.sellerStatus === "APPROVED");

    if (session?.role === "SELLER" && !isApprovedSeller && !isVerificationRoute) {
      return NextResponse.redirect(new URL("/seller/verification", request.url));
    }

    if (isApprovedSeller && isVerificationRoute) {
      return NextResponse.redirect(new URL("/seller/dashboard", request.url));
    }

    return NextResponse.next();
  }

  // 5. Handle Admin routes
  if (isAdminRoute) {
    if (!isAuthenticated || session?.role !== "ADMIN") {
      const loginUrl = new URL("/auth/buyer-login", request.url);
      loginUrl.searchParams.set("redirect_url", fullPath);
      return NextResponse.redirect(loginUrl);
    }
    return NextResponse.next();
  }

  // 6. If it's a public route and NOT a buyer protected route, allow through
  if (isPublicRoute && !isBuyerProtectedRoute) {
    return NextResponse.next();
  }

  // 7. Enforce Buyer/Seller Authentication
  if (isBuyerProtectedRoute) {
    // A. Not logged in at all -> redirect to Login
    if (!isAuthenticated) {
      const buyerLoginUrl = new URL("/auth/buyer-login", request.url);
      buyerLoginUrl.searchParams.set("redirect_url", fullPath);
      return NextResponse.redirect(buyerLoginUrl);
    }

    // B. Workers cannot access the buyer marketplace without a customer profile -> redirect to worker dashboard
    if (session?.role === "WORKER") {
      return NextResponse.redirect(new URL("/worker/dashboard", request.url));
    }

    // C. Super Admin & Sellers are completely exempt
    if (session?.role === "ADMIN" || session?.role === "SELLER") {
      return NextResponse.next();
    }

    // D. Verified buyers who completed full onboarding are granted access
    if (session?.buyerOnboardingCompleted === true) {
      return NextResponse.next();
    }

    // Otherwise, redirect to login flow
    const buyerLoginUrl = new URL("/auth/buyer-login", request.url);
    buyerLoginUrl.searchParams.set("redirect_url", fullPath);
    return NextResponse.redirect(buyerLoginUrl);
  }

  return NextResponse.next();
}, {
  frontendApiProxy: {
    enabled: true,
    path: "/__clerk",
  },
});

export const config = {
  matcher: [
    "/__clerk/:path*",
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
