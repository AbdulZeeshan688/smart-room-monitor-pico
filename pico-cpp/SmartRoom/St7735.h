// Small driver for the 1.8" ST7735 TFT on the Joy-IT RB-P-XPLR board (C++ version of st7735.py)
// Pins (printed on the board): BL GP2, DC GP3, RES GP6, CS GP17, SPI0 SCK GP18, MOSI GP19
#pragma once
#include <Arduino.h>
#include <Adafruit_GFX.h>

// RGB565, bytes swapped because the screen wants the high byte first
constexpr uint16_t rgb(uint8_t r, uint8_t g, uint8_t b) {
  return (uint16_t)((((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3)) << 8) |
         (uint16_t)((((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3)) >> 8);
}

constexpr uint16_t BLACK = rgb(0, 0, 0), WHITE = rgb(255, 255, 255);
constexpr uint16_t RED = rgb(255, 0, 0), GREEN = rgb(0, 255, 0), BLUE = rgb(0, 0, 255);
constexpr uint16_t YELLOW = rgb(255, 255, 0), CYAN = rgb(0, 255, 255);
constexpr uint16_t ORANGE = rgb(255, 140, 0), GREY = rgb(120, 120, 120);

// The picture is drawn in memory first (a "canvas"), then sent to the screen in one go with show()
class Tft : public GFXcanvas16 {
 public:
  static const int WIDTH = 128, HEIGHT = 160;

  Tft() : GFXcanvas16(WIDTH, HEIGHT) {}
  bool begin();
  void show();
  void text(const char *s, int x, int y, uint16_t color, uint8_t scale = 1);

 private:
  void cmd(uint8_t c, const uint8_t *data = nullptr, size_t len = 0);
};
