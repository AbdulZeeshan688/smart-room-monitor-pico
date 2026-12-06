#include "St7735.h"
#include <SPI.h>
#include <hardware/spi.h>

static const int PIN_SCK = 18, PIN_MOSI = 19, PIN_CS = 17, PIN_DC = 3, PIN_RST = 6, PIN_BL = 2;

void Tft::cmd(uint8_t c, const uint8_t *data, size_t len) {
  digitalWrite(PIN_CS, LOW);
  digitalWrite(PIN_DC, LOW);
  spi_write_blocking(spi0, &c, 1);
  if (data && len) {
    digitalWrite(PIN_DC, HIGH);
    spi_write_blocking(spi0, data, len);
  }
  digitalWrite(PIN_CS, HIGH);
}

bool Tft::begin() {
  if (!getBuffer()) return false;  // not enough memory for the picture

  pinMode(PIN_CS, OUTPUT);  digitalWrite(PIN_CS, HIGH);
  pinMode(PIN_DC, OUTPUT);
  pinMode(PIN_RST, OUTPUT);
  pinMode(PIN_BL, OUTPUT);
  SPI.setSCK(PIN_SCK);
  SPI.setTX(PIN_MOSI);
  SPI.begin();
  SPI.beginTransaction(SPISettings(20000000, MSBFIRST, SPI_MODE0));

  digitalWrite(PIN_RST, HIGH); delay(5);
  digitalWrite(PIN_RST, LOW);  delay(20);
  digitalWrite(PIN_RST, HIGH); delay(150);
  cmd(0x01); delay(150);                         // software reset
  cmd(0x11); delay(255);                         // wake up

  const uint8_t frame[] = {0x01, 0x2C, 0x2D};    // frame rate
  cmd(0xB1, frame, 3);
  cmd(0xB2, frame, 3);
  const uint8_t frame3[] = {0x01, 0x2C, 0x2D, 0x01, 0x2C, 0x2D};
  cmd(0xB3, frame3, 6);
  const uint8_t b4[] = {0x07};                   cmd(0xB4, b4, 1);
  const uint8_t c0[] = {0xA2, 0x02, 0x84};       cmd(0xC0, c0, 3);   // power
  const uint8_t c1[] = {0xC5};                   cmd(0xC1, c1, 1);
  const uint8_t c2[] = {0x0A, 0x00};             cmd(0xC2, c2, 2);
  const uint8_t c3[] = {0x8A, 0x2A};             cmd(0xC3, c3, 2);
  const uint8_t c4[] = {0x8A, 0xEE};             cmd(0xC4, c4, 2);
  const uint8_t c5[] = {0x0E};                   cmd(0xC5, c5, 1);
  cmd(0x20);                                     // colours not inverted
  const uint8_t madctl[] = {0xC8};               cmd(0x36, madctl, 1); // orientation + BGR order
  const uint8_t colmod[] = {0x05};               cmd(0x3A, colmod, 1); // 16-bit colour
  const uint8_t gp[] = {0x02, 0x1C, 0x07, 0x12, 0x37, 0x32, 0x29, 0x2D,
                        0x29, 0x25, 0x2B, 0x39, 0x00, 0x01, 0x03, 0x10};
  cmd(0xE0, gp, 16);
  const uint8_t gn[] = {0x03, 0x1D, 0x07, 0x06, 0x2E, 0x2C, 0x29, 0x2D,
                        0x2E, 0x2E, 0x37, 0x3F, 0x00, 0x00, 0x02, 0x10};
  cmd(0xE1, gn, 16);
  cmd(0x13); delay(10);                          // normal mode
  cmd(0x29); delay(100);                         // display on
  digitalWrite(PIN_BL, HIGH);                    // backlight on
  return true;
}

void Tft::show() {
  const uint8_t cols[] = {0, 0, 0, WIDTH - 1};
  const uint8_t rows[] = {0, 0, 0, HEIGHT - 1};
  cmd(0x2A, cols, 4);
  cmd(0x2B, rows, 4);
  cmd(0x2C);
  digitalWrite(PIN_CS, LOW);
  digitalWrite(PIN_DC, HIGH);
  spi_write_blocking(spi0, (const uint8_t *)getBuffer(), WIDTH * HEIGHT * 2);
  digitalWrite(PIN_CS, HIGH);
}

void Tft::text(const char *s, int x, int y, uint16_t color, uint8_t scale) {
  setTextSize(scale);
  setTextColor(color);  // no background colour = transparent text
  setCursor(x, y);
  print(s);
}
