-- CreateTable
CREATE TABLE "audition_campaigns" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "role_name" TEXT NOT NULL,
    "scenario_id" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audition_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audition_submissions" (
    "id" TEXT NOT NULL,
    "campaign_id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "candidate_name" TEXT NOT NULL,
    "candidate_email" TEXT NOT NULL,
    "overall_score" DOUBLE PRECISION NOT NULL,
    "criteria_json" JSONB NOT NULL,
    "transcript_json" JSONB NOT NULL,
    "turning_point" TEXT,
    "completed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audition_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "readiness_certificates" (
    "id" TEXT NOT NULL,
    "cert_code" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "holder_name" TEXT NOT NULL,
    "org_display_name" TEXT NOT NULL,
    "track_name" TEXT NOT NULL,
    "avg_score" DOUBLE PRECISION NOT NULL,
    "passed_session_ids" JSONB NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "readiness_certificates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "audition_campaigns_slug_key" ON "audition_campaigns"("slug");

-- CreateIndex
CREATE INDEX "audition_campaigns_org_id_created_at_idx" ON "audition_campaigns"("org_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "audition_submissions_campaign_id_candidate_email_key" ON "audition_submissions"("campaign_id", "candidate_email");

-- CreateIndex
CREATE INDEX "audition_submissions_campaign_id_overall_score_idx" ON "audition_submissions"("campaign_id", "overall_score");

-- CreateIndex
CREATE INDEX "audition_submissions_org_id_completed_at_idx" ON "audition_submissions"("org_id", "completed_at");

-- CreateIndex
CREATE UNIQUE INDEX "readiness_certificates_cert_code_key" ON "readiness_certificates"("cert_code");

-- CreateIndex
CREATE INDEX "readiness_certificates_org_id_issued_at_idx" ON "readiness_certificates"("org_id", "issued_at");

-- CreateIndex
CREATE INDEX "readiness_certificates_user_id_issued_at_idx" ON "readiness_certificates"("user_id", "issued_at");
