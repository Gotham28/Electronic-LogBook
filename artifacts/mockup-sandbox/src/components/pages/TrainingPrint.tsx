import { useState, useEffect } from "react";
import { useLocation } from "wouter";
import { bookDays, bookRegisters, type BookEntry, type BookSummary, type Register } from "@workspace/api-zod";
import { apiGet } from "@/lib/apiClient";

function RegisterPage({
  section,
  rows,
  images,
  number,
  all,
}: {
  section: Register;
  rows: BookEntry[];
  images: Record<number, string>;
  number: number;
  all: BookEntry[];
}) {
  const groups = section.id === "attendance" || section.id === "reflection" ? ["1", "2", "3"] : [""];
  const wide = section.fields.length > 4 || section.photo;
  return (
    <section id={"reg-" + section.id}>
      <h2>
        {number < 23 ? number + ". " : ""}
        {section.title}
      </h2>
      {section.id === "appraisal" && <p>1–3 Not satisfactory · 4–6 Satisfactory · 7–9 More than satisfactory</p>}
      {groups.map((year) => {
        const entries = rows.filter((r) => !year || r.values.year === year);
        return (
          <div key={year}>
            {year && <h3>Year {year}</h3>}
            <table>
              <thead>
                <tr>
                  <th>No.</th>
                  <th>{section.dateLabel ?? "Date"}</th>
                  {wide ? <th>Details</th> : section.fields.map((f) => <th key={f.key}>{f.label}</th>)}
                  {section.posting && <th>Days</th>}
                  <th>{section.signer} verification</th>
                </tr>
              </thead>
              <tbody>
                {entries.length === 0 && (
                  <tr>
                    <td colSpan={3 + (wide ? 1 : section.fields.length) + (section.posting ? 1 : 0)}>
                      No entries
                    </td>
                  </tr>
                )}
                {entries.map((row, i) => {
                  const posting = row.postingId && all.find((p) => p.id === row.postingId);
                  return (
                    <tr key={row.id}>
                      <td>{i + 1}</td>
                      <td>{row.date}</td>
                      {wide ? (
                        <td>
                          {posting && (
                            <p>
                              Posting · {posting.values.unit} ({posting.date} – {posting.values.end})
                            </p>
                          )}
                          {section.fields.map(
                            (f) =>
                              row.values[f.key] && (
                                <p key={f.key}>
                                  <b>{f.label}</b> — {row.values[f.key]}
                                </p>
                              ),
                          )}
                          {images[row.id] && <img src={images[row.id]} alt="Supporting evidence" />}
                          {section.id === "appraisal" && (
                            <p className="tb-sign">Assessee __________ Consultant __________ HOD __________</p>
                          )}
                        </td>
                      ) : (
                        section.fields.map((f) => <td key={f.key}>{row.values[f.key]}</td>)
                      )}
                      {section.posting && <td>{bookDays(row.date, row.values.end)}</td>}
                      <td>
                        {row.status === "verified" && row.signedAt ? (
                          <>
                            {row.signedBy}
                            <br />
                            {new Date(row.signedAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}
                          </>
                        ) : (
                          row.status
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      })}
    </section>
  );
}
export function TrainingPrint({
  rows,
  profile,
}: {
  rows: BookEntry[];
  profile: NonNullable<BookSummary["profile"]>;
}) {
  const [, go] = useLocation();
  const [images, setImages] = useState<Record<number, string>>({});
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    const load = async () => {
      const loaded: Record<number, string> = {};
      for (const row of rows.filter((r) => r.hasPhoto)) {
        if (!live) return;
        const { jpeg } = await apiGet<{ jpeg: string }>("/api/training-book/entries/" + row.id + "/image");
        const img = new Image();
        img.src = jpeg;
        await img.decode();
        loaded[row.id] = jpeg;
      }
      if (live) {
        setImages(loaded);
        setReady(true);
      }
    };
    load().catch(() => {
      if (live) setError(true);
    });
    return () => {
      live = false;
    };
  }, [rows]);
  const course = rows.find((row) => row.section === "course");
  const registers = bookRegisters.slice(1);
  const ordered = [...rows].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  return (
    <main className="tb-print">
      <nav className="print:hidden">
        <button onClick={() => go("/training-book")}>← Registers</button>
        <button disabled={!ready} onClick={() => window.print()}>
          Print / Save PDF
        </button>
        {!ready && (
          <span role="status">{error ? "Image unavailable. Reload before printing." : "Preparing images…"}</span>
        )}
      </nav>
      {ready && (
        <>
          <section>
            <h1>Record of post-graduate course</h1>
            {course && images[course.id] && <img className="tb-photo" src={images[course.id]} alt="Resident" />}
            <h2>{profile.name}</h2>
            <p>{profile.college} · Department of Paediatrics</p>
            <p>
              {course?.values.degree ?? "MD Paediatrics"} · {course?.values.period ?? profile.batch}
            </p>
            <p>Joining date — {profile.joined}</p>
            <p>Registration — {profile.registration}</p>
            <p>Guide — {profile.guide ?? "________________"}</p>
            <p className="tb-sign">Student ____________ Guide ____________ HOD ____________ Date ____________</p>
            <h2>Education and affiliations</h2>
            {bookRegisters[0].fields.slice(2).map((f) => (
              <p key={f.key}>
                <b>{f.label}</b> — {course?.values[f.key] || "__________"}
              </p>
            ))}
          </section>
          <section>
            <h1>Certificate</h1>
            <p>
              Certified that the content of this Log book is a bonafide work of Dr. {profile.name}, a post graduate
              student in the Department of Pediatrics, {profile.college} for the academic year{" "}
              {course?.values.period ?? profile.batch}.
            </p>
            <p className="tb-sign">Guide Signature ______________ Professor / HOD Signature ______________</p>
            <h2>PG training programme</h2>
            <p>
              Lectures, applied basic sciences, bedside clinics, case presentations, faculty lectures, symposia,
              journal clubs, biopsy conferences, radiology discussions and graded clinical responsibility.
            </p>
            <h2>Evaluation</h2>
            <p>
              Knowledge, judgement, keenness to learn, punctuality and promptness, willingness to work, initiative,
              reliability, clinical skill, behaviour with patients, attitude towards relatives and colleagues, and
              ability to express.
            </p>
            <p>
              A · Excellent above 75% &nbsp; B · Good 60–75% &nbsp; C · Satisfactory 50–60% &nbsp; D · Poor 30–50%
              &nbsp; E · Bad below 30%
            </p>
          </section>
          <section>
            <h1>Index</h1>
            <ol>
              {registers.slice(0, 22).map((s) => (
                <li key={s.id}>
                  <a href={"#reg-" + s.id}>{s.title}</a>
                </li>
              ))}
            </ol>
            <a href="#reg-portfolio">Portfolio</a>
          </section>
          {registers.map((s, i) => (
            <RegisterPage
              key={s.id}
              section={s}
              number={i + 1}
              rows={ordered.filter((r) => r.section === s.id)}
              all={rows}
              images={images}
            />
          ))}
          <section>
            <h2>Final certification</h2>
            <p>This is to certify that the book has __________ no. of pages and the contents are authentic.</p>
            <p className="tb-sign">Signature of HOD ____________________</p>
          </section>
        </>
      )}
    </main>
  );
}
