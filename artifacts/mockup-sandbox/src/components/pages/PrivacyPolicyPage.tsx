import * as React from "react";
import { ChevronLeft } from "lucide-react";

export function PrivacyPolicyPage() {
  return (
    <div className="fp-privacy-policy-page fp-shared-page fp-policy-page fp-policy-standalone min-h-screen bg-mist py-12 px-4 sm:px-6 lg:px-8 font-sans">
      <div className="fp-policy-container max-w-3xl mx-auto bg-white p-8 sm:p-12 shadow-sm rounded-3xl border border-line-soft">
        <a href="/" className="inline-flex items-center text-sm font-medium text-forest hover:text-forest mb-8 transition-colors">
          <ChevronLeft className="w-4 h-4 mr-1" /> Back to Home
        </a>

        <h1 className="fp-section-title fp-policy-title text-4xl font-bold text-ink mb-2">Privacy Policy</h1>
        <p className="fp-policy-updated text-sm text-helper mb-10 pb-6 border-b border-line-soft">Last updated: {new Date().toLocaleDateString()}</p>

        <div className="space-y-8 text-ink leading-relaxed">
          <section className="fp-card fp-policy-block">
            <h2 className="fp-section-title text-xl font-bold text-ink mb-3">1. What data we collect</h2>
            <p>We collect your name, email address, registration/login credentials, department and role information, clinical case logs, procedure logs, academic activity records, attendance and leave records, and assessment results.</p>
          </section>

          <section className="fp-card fp-policy-block">
            <h2 className="fp-section-title text-xl font-bold text-ink mb-3">2. Why we collect it</h2>
            <p>This data is collected solely to administer postgraduate medical training records - tracking case/procedure completion, academic activity, attendance, and supervisor approvals, in line with MCI/NMC postgraduate training requirements.</p>
          </section>

          <section className="fp-card fp-policy-block">
            <h2 className="fp-section-title text-xl font-bold text-ink mb-3">3. How long we keep it</h2>
            <p>Data is retained for as long as you remain an active student or faculty member on the platform. When a student completes or exits their training program, or a faculty member leaves, their account and associated data are removed.</p>
          </section>

          <section className="fp-card fp-policy-block">
            <h2 className="fp-section-title text-xl font-bold text-ink mb-3">4. Who can access your data</h2>
            <p>Your data is visible to authorized personnel within your department (e.g. your HOD, supervising faculty) and platform administrators, strictly for training administration purposes. We do not sell or share your data with third parties for marketing purposes.</p>
          </section>

          <section className="fp-card fp-policy-block">
            <h2 className="fp-section-title text-xl font-bold text-ink mb-3">5. Children's Data</h2>
            <p>E-LogBook is intended solely for use by postgraduate medical trainees, faculty, and administrative staff at affiliated institutions, all of whom are adults. We do not knowingly collect or process personal data from individuals under the age of 18. If you believe a minor has provided personal data to this platform, please contact our Grievance Officer immediately so it can be removed.</p>
          </section>

          <section className="fp-card fp-policy-block">
            <h2 className="fp-section-title text-xl font-bold text-ink mb-3">6. Your Rights</h2>
            <p>Under Section 11 of the Digital Personal Data Protection Act, 2023, you have the right to: access your data, request correction, request erasure, withdraw consent, nominate someone to act on your behalf, and file a grievance. See our <a href="/data-rights" className="text-forest hover:underline">Data Rights page</a> for how to exercise these.</p>
          </section>

          <section className="fp-card fp-policy-block">
            <h2 className="fp-section-title text-xl font-bold text-ink mb-3">7. Contact</h2>
            <p>For any questions or concerns about this policy, contact our Grievance Officer:</p>
            <div className="mt-4 p-4 bg-mist rounded-xl border border-line-soft">
              <p className="font-semibold text-ink">CEO</p>
              <p>Email: <a href="mailto:gothoslabs@gmail.com" className="text-forest hover:underline">gothoslabs@gmail.com</a></p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
