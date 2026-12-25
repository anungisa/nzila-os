export const dynamic = 'force-dynamic';

import { Metadata } from "next";
import { requireUser, hasMinRole } from "@/lib/api-auth-guard";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeading } from "@/components/dashboard/page-heading";
import { CommitteesPage } from "./committees-page";

type PageProps = {
  params: Promise<{ locale: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "committeesPage" });
  return {
    title: t("metaTitle"),
    description: t("metaDescription"),
  };
}

export default async function Page({ params }: PageProps) {
  let user;
  try {
    user = await requireUser();
  } catch {
    redirect("/login");
  }

  // Committees are readable for members (API readRole='member' and sidebar link
  // is visible to union members). Keep write actions role-gated inside
  // CommitteesPage via readOnly handling.
  const hasAccess = await hasMinRole("member");
  if (!hasAccess) {
    redirect("/dashboard");
  }

  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "committeesPage" });
  return (
    <>
      <PageHeading title={t("metaTitle")} description={t("metaDescription")} />
      <CommitteesPage userRole={user.roles?.[0] ?? "member"} />
    </>
  );
}
