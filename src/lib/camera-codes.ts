/**
 * Умеет ли этот браузер читать штрих-коды камерой.
 *
 * Чтение — встроенная возможность браузера (BarcodeDetector), а не наша: есть
 * в Chrome на Android, а на Windows и в Safari на iPhone её нет.
 */
export const CAMERA_READS_CODES = typeof window !== "undefined" && "BarcodeDetector" in window;
