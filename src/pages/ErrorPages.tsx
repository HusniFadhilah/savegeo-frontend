import { Component, type ErrorInfo, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useBilingualCopy } from "@/hooks/useBilingualCopy";

export const ERROR_CODES = ["400", "401", "403", "404", "408", "429", "500", "502", "503", "504", "network"] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

type ErrorCopy = { category: string; title: string; description: string };

const ERROR_COPY: Record<ErrorCode, { id: ErrorCopy; en: ErrorCopy }> = {
  "400": {
    id: { category: "Permintaan tidak valid", title: "Permintaan belum dapat diproses", description: "Periksa kembali data atau alamat yang Anda kirim, lalu coba lagi." },
    en: { category: "Invalid request", title: "This request could not be processed", description: "Check the information or address you submitted, then try again." },
  },
  "401": {
    id: { category: "Perlu masuk", title: "Sesi Anda perlu diperbarui", description: "Silakan masuk ke SAVEGEO untuk melanjutkan ke halaman yang diminta." },
    en: { category: "Sign in required", title: "Your session needs a refresh", description: "Sign in to SAVEGEO to continue to the page you requested." },
  },
  "403": {
    id: { category: "Akses terbatas", title: "Halaman ini belum dapat diakses", description: "Akun Anda belum memiliki izin untuk membuka halaman ini. Hubungi administrator jika Anda memerlukan akses." },
    en: { category: "Restricted access", title: "You cannot access this page yet", description: "Your account does not have permission to open this page. Contact an administrator if you need access." },
  },
  "404": {
    id: { category: "Halaman tidak ditemukan", title: "Sepertinya halaman ini tersesat", description: "Alamat mungkin salah atau halaman sudah dipindahkan. Mari kembali ke peta SAVEGEO." },
    en: { category: "Page not found", title: "This page seems to have wandered off", description: "The address may be incorrect or the page may have moved. Let’s return to the SAVEGEO map." },
  },
  "408": {
    id: { category: "Waktu permintaan habis", title: "Analisis ini membutuhkan waktu lebih lama", description: "Koneksi atau proses analisis terputus sebelum selesai. Anda dapat mencoba kembali." },
    en: { category: "Request timed out", title: "This analysis is taking longer", description: "The connection or analysis stopped before it finished. You can try again." },
  },
  "429": {
    id: { category: "Terlalu banyak permintaan", title: "SAVEGEO sedang memproses banyak permintaan", description: "Tunggu sebentar sebelum mencoba kembali agar layanan dapat menyelesaikan antrean." },
    en: { category: "Too many requests", title: "SAVEGEO is handling many requests", description: "Wait a moment before trying again so the service can work through its queue." },
  },
  "500": {
    id: { category: "Gangguan sistem", title: "Ada kendala saat membuka halaman", description: "Terjadi kesalahan yang tidak terduga. Coba muat ulang halaman atau kembali beberapa saat lagi." },
    en: { category: "System error", title: "We hit a problem opening this page", description: "An unexpected error occurred. Reload the page or come back in a little while." },
  },
  "502": {
    id: { category: "Koneksi layanan terganggu", title: "Layanan belum merespons dengan baik", description: "Koneksi ke salah satu layanan SAVEGEO sedang bermasalah. Silakan coba kembali." },
    en: { category: "Service connection issue", title: "A service did not respond correctly", description: "A connection to one of SAVEGEO’s services is having trouble. Please try again." },
  },
  "503": {
    id: { category: "Layanan sementara tidak tersedia", title: "SAVEGEO sedang beristirahat sebentar", description: "Layanan mungkin sedang diperbarui atau mengalami lonjakan permintaan. Coba kembali dalam beberapa saat." },
    en: { category: "Service temporarily unavailable", title: "SAVEGEO is taking a short break", description: "The service may be updating or handling a traffic spike. Please try again shortly." },
  },
  "504": {
    id: { category: "Batas waktu layanan", title: "Layanan belum selesai merespons", description: "Proses memerlukan waktu lebih lama dari perkiraan. Coba kembali, atau buka beranda dahulu." },
    en: { category: "Service timeout", title: "The service took too long to respond", description: "The process took longer than expected. Try again, or return to the home page first." },
  },
  network: {
    id: { category: "Koneksi terputus", title: "Kami tidak dapat menjangkau SAVEGEO", description: "Periksa koneksi internet Anda. Setelah tersambung kembali, muat ulang halaman ini." },
    en: { category: "Connection lost", title: "We cannot reach SAVEGEO", description: "Check your internet connection. Once you are back online, reload this page." },
  },
};

function isErrorCode(value: string | undefined): value is ErrorCode {
  return ERROR_CODES.some((code) => code === value);
}

export function ErrorStatusRoute() {
  const { code } = useParams();
  return <ErrorPage code={isErrorCode(code) ? code : "404"} />;
}

export function ErrorPage({ code, onRetry }: { code: ErrorCode; onRetry?: () => void }) {
  const c = useBilingualCopy();
  const navigate = useNavigate();
  const location = useLocation();
  const copy = ERROR_COPY[code];
  const title = c(copy.id.title, copy.en.title);
  const description = c(copy.id.description, copy.en.description);
  const signInRequired = code === "401";
  const retryAvailable = code === "408" || code === "429" || code === "500" || code === "502" || code === "503" || code === "504" || code === "network";
  const primaryLabel = signInRequired
    ? c("Masuk ke SAVEGEO", "Sign in to SAVEGEO")
    : retryAvailable
      ? c("Coba lagi", "Try again")
      : code === "403"
        ? c("Ke dashboard", "Go to dashboard")
        : c("Kembali ke beranda", "Back to home");

  const retry = onRetry ?? (() => window.location.reload());

  return (
    <main className="sg-error-page" data-error-code={code}>
      <section className="sg-error-content" aria-labelledby="sg-error-title">
        <Link className="sg-error-brand" to="/" aria-label="SAVEGEO — beranda">
          <img src="/images/savegeo-logo.svg" alt="" />
          <span><strong>SAVEGEO</strong><small>{c("Analitik geospasial dan lingkungan", "Geospatial and environmental analytics")}</small></span>
        </Link>

        <div className="sg-error-code" role="img" aria-label={code === "network" ? "Offline" : `Error ${code}`}>
          {code === "network" ? "OFFLINE" : code}
        </div>

        <ErrorIllustration code={code} label={c("Ilustrasi satelit SAVEGEO sedang mencari jalur kembali", "An illustration of a SAVEGEO satellite finding its way back")} />

        <p className="sg-error-category">{c(copy.id.category, copy.en.category)}</p>
        <h1 id="sg-error-title">{title}</h1>
        <p className="sg-error-description">{description}</p>

        <div className="sg-error-actions">
          {signInRequired ? (
            <Link className="sg-error-button sg-error-button-primary" to="/login">
              <i className="bi bi-box-arrow-in-right" aria-hidden="true" />{primaryLabel}
            </Link>
          ) : retryAvailable ? (
            <button className="sg-error-button sg-error-button-primary" type="button" onClick={retry}>
              <i className="bi bi-arrow-clockwise" aria-hidden="true" />{primaryLabel}
            </button>
          ) : (
            <Link className="sg-error-button sg-error-button-primary" to={code === "403" ? "/dashboard" : "/"}>
              <i className={`bi ${code === "403" ? "bi-grid-1x2" : "bi-house-door"}`} aria-hidden="true" />{primaryLabel}
            </Link>
          )}
          <button className="sg-error-button sg-error-button-secondary" type="button" onClick={() => location.key !== "default" ? navigate(-1) : navigate("/")}>
            <i className="bi bi-arrow-left" aria-hidden="true" />{c("Halaman sebelumnya", "Previous page")}
          </button>
        </div>

        <p className="sg-error-help">{c("Jika kendala berlanjut, silakan hubungi administrator SAVEGEO.", "If the problem continues, please contact your SAVEGEO administrator.")}</p>
      </section>
    </main>
  );
}

function ErrorIllustration({ code, label }: { code: ErrorCode; label: string }) {
  const isServerIssue = code === "500" || code === "502" || code === "503" || code === "504";
  return (
    <svg className="sg-error-illustration" viewBox="0 0 420 250" role="img" aria-label={label} xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="sg-orbit-bg" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#eaf5e5" /><stop offset="1" stopColor="#d9eee7" /></linearGradient>
        <linearGradient id="sg-map-fill" x1="0" y1="0" x2="0.9" y2="1"><stop stopColor="#fff" /><stop offset="1" stopColor="#e9f1e6" /></linearGradient>
        <linearGradient id="sg-satellite-fill" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#b7e36d" /><stop offset="1" stopColor="#4ca05a" /></linearGradient>
        <linearGradient id="sg-robot-fill" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#fff" /><stop offset="1" stopColor="#dce8de" /></linearGradient>
        <filter id="sg-soft-shadow" x="-30%" y="-30%" width="160%" height="180%"><feDropShadow dx="0" dy="7" stdDeviation="6" floodColor="#1a4d30" floodOpacity=".16" /></filter>
      </defs>
      <ellipse cx="210" cy="223" rx="132" ry="12" fill="#285e3c" opacity=".09" />
      <circle cx="205" cy="125" r="100" fill="url(#sg-orbit-bg)" />
      <ellipse cx="205" cy="125" rx="139" ry="61" fill="none" stroke="#80b58a" strokeDasharray="4 7" strokeWidth="1.5" transform="rotate(-18 205 125)" />
      <path d="M79 153c22-52 78-83 135-75 31 4 57 18 75 40" fill="none" stroke="#fff" strokeLinecap="round" strokeWidth="6" opacity=".7" />

      <g filter="url(#sg-soft-shadow)" transform="rotate(-7 195 166)">
        <path d="m101 143 55-25 47 15 47-22 42 17v69l-50 24-46-16-51 20-44-17z" fill="url(#sg-map-fill)" stroke="#c7d8c8" strokeWidth="2" />
        <path d="m156 118 2 73m45-58-1 72m48-94v88m-150-38 45 17 53-19 48 18 45-22" fill="none" stroke="#b4d8ac" strokeWidth="2" />
        <path d="m108 157 43 15 50-19 49 16 38-18" fill="none" stroke="#e6b75b" strokeDasharray="4 5" strokeLinecap="round" strokeWidth="3" />
        <path d="M128 179c11-16 24-20 37-13 12 6 19 2 25-6 9-11 20-12 32-2 9 8 17 10 26 6 9-5 17-5 28 2v28l-40 19-46-16-50 19-12-5z" fill="#a8d39c" opacity=".55" />
        <circle cx="201" cy="154" r="6" fill="#e88945" stroke="#fff" strokeWidth="3" />
      </g>

      <g className="sg-error-satellite" transform="translate(271 32) rotate(12)">
        <path d="m22 33 18-12M82 46l17 12" stroke="#526f5b" strokeWidth="3" strokeLinecap="round" />
        <rect x="0" y="14" width="28" height="39" rx="5" fill="#367c46" stroke="#fff" strokeWidth="3" />
        <path d="M5 20h18m-18 7h18m-18 7h18m-18 7h18" stroke="#b7e36d" strokeWidth="2" />
        <rect x="74" y="27" width="28" height="39" rx="5" fill="#367c46" stroke="#fff" strokeWidth="3" />
        <path d="M79 33h18m-18 7h18m-18 7h18m-18 7h18" stroke="#b7e36d" strokeWidth="2" />
        <rect x="27" y="24" width="48" height="34" rx="9" fill="url(#sg-satellite-fill)" stroke="#fff" strokeWidth="3" />
        <circle cx="51" cy="41" r="8" fill="#fff" opacity=".9" />
        <circle cx="51" cy="41" r="4" fill="#e9a44a" />
        <path d="M51 23v-9m-8 0h16" stroke="#536e58" strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="51" cy="11" r="3.5" fill="#e9a44a" />
      </g>

      <g filter="url(#sg-soft-shadow)" transform="translate(154 99)">
        <path d="M26 45c-12 6-18 20-15 37l5 26h42l5-30c3-18-4-30-18-34z" fill="url(#sg-robot-fill)" stroke="#c7d8c8" strokeWidth="2" />
        <path d="M22 54 5 69l13 9m43-22 13 15-11 10" fill="none" stroke="#d8e4d8" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
        <path d="m21 101-5 30m38-29 7 29" stroke="#73967a" strokeWidth="10" strokeLinecap="round" />
        <path d="M10 130h14m34 0h14" stroke="#496b50" strokeWidth="6" strokeLinecap="round" />
        <path d="M21 13c0-12 9-20 21-20s21 8 21 20v14H21z" fill="#fff" stroke="#c7d8c8" strokeWidth="2" />
        <rect x="17" y="4" width="48" height="8" rx="4" fill="#367c46" />
        <circle cx="34" cy="15" r="3" fill="#253d2c" />
        <circle cx="51" cy="15" r="3" fill="#253d2c" />
        <path d="M36 24q7 6 14 0" fill="none" stroke="#e88945" strokeLinecap="round" strokeWidth="2.5" />
        <path d="M6 77h53v25H6z" fill="#e3a64d" stroke="#fff" strokeWidth="2" />
        <path d="M14 84h14m-14 7h33" stroke="#fff4d8" strokeLinecap="round" strokeWidth="3" />
      </g>

      <g transform="translate(312 128)">
        <path d="M0 0 4 10l11 1-8 7 2 11-9-6-9 6 2-11-8-7 11-1z" fill={isServerIssue ? "#e88945" : "#b7ce55"} stroke="#fff" strokeWidth="2" />
      </g>
      <circle cx="91" cy="76" r="5" fill="#e88945" />
      <circle cx="329" cy="82" r="4" fill="#6ea877" />
      <circle cx="110" cy="111" r="3" fill="#6ea877" />
      <path d="M60 60h29" stroke="#fff" strokeLinecap="round" strokeWidth="7" opacity=".8" />
    </svg>
  );
}

type ErrorBoundaryProps = { children: ReactNode };
type ErrorBoundaryState = { hasError: boolean };

export class AppErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(_error: Error): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // The boundary intentionally keeps diagnostics out of the user-facing page.
  }

  private retry = () => this.setState({ hasError: false });

  render() {
    return this.state.hasError ? <ErrorPage code="500" onRetry={this.retry} /> : this.props.children;
  }
}
