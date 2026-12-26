import type { PihpsFailureReason } from "#/data/admin-pihps-schema.ts"
import type { PihpsHealth } from "#/data/health-schema.ts"

export const PENDING_PHOTO_EXPIRED_TITLE = "Foto kedaluwarsa."

export const PENDING_PHOTO_EXPIRED_BODY =
  "Foto bukti hanya disimpan 30 hari sejak laporan dikirim. Laporan tetap bisa diterima atau ditolak tanpa foto."

export type SignedOutNotice = "expired" | "signedOut" | "unavailable" | null

/** Visible message after a failed sign-in, by HTTP status. 0 is a network failure. */
export function signInFailureCopy(status: number): string {
  switch (status) {
    case 400:
    case 401:
      return "Email atau kata sandi salah."
    case 403:
      return "Permintaan ditolak. Muat ulang halaman ini lalu coba lagi."
    case 429:
      return "Terlalu banyak percobaan. Tunggu satu menit lalu coba lagi."
    case 503:
      return "Masuk admin belum dikonfigurasi di server."
    default:
      return "Server tidak dapat dihubungi. Periksa koneksi lalu coba lagi."
  }
}

export function signedOutNoticeCopy(notice: Exclude<SignedOutNotice, null>): string {
  switch (notice) {
    case "expired":
      return "Sesi berakhir. Masuk lagi untuk melanjutkan."
    case "signedOut":
      return "Anda sudah keluar."
    case "unavailable":
      return "Status sesi tidak dapat diperiksa. Coba masuk lagi."
    default: {
      const _exhaustive: never = notice
      return _exhaustive
    }
  }
}

export function pihpsStatusLabel(status: PihpsHealth["status"]): string {
  switch (status) {
    case "ok":
      return "Normal"
    case "waiting":
      return "Menunggu survei hari ini"
    case "degraded":
      return "Tertunda"
    case "unavailable":
      return "Tidak dapat diperiksa"
    default: {
      const _exhaustive: never = status
      return _exhaustive
    }
  }
}

export function pihpsStatusDescription(status: PihpsHealth["status"]): string {
  switch (status) {
    case "ok":
      return "Semua survei hari kerja sampai hari ini sudah diperiksa."
    case "waiting":
      return "Survei hari ini belum terbit; pemeriksaan terakhir dijadwalkan 17.15 WIB."
    case "degraded":
      return "Ada survei yang belum berhasil diperiksa atau percobaan terakhir gagal."
    case "unavailable":
      return "Catatan pemantauan tidak dapat dibaca dari database."
    default: {
      const _exhaustive: never = status
      return _exhaustive
    }
  }
}

/** Safe reason from the stored category only. Never shows raw error text. */
export function pihpsFailureCopy(reason: PihpsFailureReason): string {
  switch (reason) {
    case "fetch":
      return "Permintaan ke PIHPS gagal atau balasannya tidak dapat dibaca."
    case "decode":
      return "Format data PIHPS tidak dikenali."
    case "store":
      return "Data PIHPS gagal disimpan ke database."
    case "unexpected":
      return "Terjadi galat tak terduga saat impor."
    case "unknown":
      return "Jenis galat tidak tercatat."
    default: {
      const _exhaustive: never = reason
      return _exhaustive
    }
  }
}
