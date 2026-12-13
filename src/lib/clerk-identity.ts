import { auth, currentUser } from "@clerk/nextjs/server";

export async function getVerifiedClerkIdentity(): Promise<{
  id: string;
  email: string;
  name: string;
  image: string | null;
} | null> {
  const { userId } = await auth();
  if (!userId) return null;

  const clerkUser = await currentUser();
  if (!clerkUser || clerkUser.id !== userId) {
    return null;
  }

  const primaryEmailObj =
    clerkUser.emailAddresses?.find((e) => e.id === clerkUser.primaryEmailAddressId) ||
    clerkUser.emailAddresses?.[0];

  const email = primaryEmailObj?.emailAddress?.trim().toLowerCase();
  if (!email) {
    return null;
  }

  return {
    id: clerkUser.id,
    email,
    name: [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" ") ||
      clerkUser.username ||
      "Conscious Buyer",
    image: clerkUser.imageUrl || null,
  };
}
