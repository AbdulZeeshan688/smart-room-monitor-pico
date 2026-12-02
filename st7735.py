# Small driver for the 1.8" ST7735 TFT on the Joy-IT RB-P-XPLR board
# Pins (printed on the board): BL GP2, DC GP3, RES GP6, CS GP17, SPI0 SCK GP18, MOSI GP19

import time, framebuf
from machine import Pin, SPI

WIDTH, HEIGHT = 128, 160


def rgb(r, g, b):
    # RGB565, bytes swapped because the screen wants the high byte first
    c = ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3)
    return ((c & 0xFF) << 8) | (c >> 8)


BLACK, WHITE = rgb(0, 0, 0), rgb(255, 255, 255)
RED, GREEN, BLUE = rgb(255, 0, 0), rgb(0, 255, 0), rgb(0, 0, 255)
YELLOW, CYAN, ORANGE, GREY = rgb(255, 255, 0), rgb(0, 255, 255), rgb(255, 140, 0), rgb(120, 120, 120)


class TFT(framebuf.FrameBuffer):
    def __init__(self, sck=18, mosi=19, cs=17, dc=3, rst=6, bl=2, x_off=0, y_off=0):
        self.spi = SPI(0, baudrate=20_000_000, sck=Pin(sck), mosi=Pin(mosi))
        self.cs, self.dc, self.rst, self.bl = Pin(cs, Pin.OUT, value=1), Pin(dc, Pin.OUT), Pin(rst, Pin.OUT), Pin(bl, Pin.OUT)
        self.x_off, self.y_off = x_off, y_off
        self.buf = bytearray(WIDTH * HEIGHT * 2)
        super().__init__(self.buf, WIDTH, HEIGHT, framebuf.RGB565)
        self.init()

    def cmd(self, c, data=None):
        self.cs(0)
        self.dc(0)
        self.spi.write(bytes([c]))
        if data:
            self.dc(1)
            self.spi.write(bytes(data))
        self.cs(1)

    def init(self):
        self.rst(1); time.sleep_ms(5)
        self.rst(0); time.sleep_ms(20)
        self.rst(1); time.sleep_ms(150)
        self.cmd(0x01); time.sleep_ms(150)            # software reset
        self.cmd(0x11); time.sleep_ms(255)            # wake up
        self.cmd(0xB1, [0x01, 0x2C, 0x2D])            # frame rate
        self.cmd(0xB2, [0x01, 0x2C, 0x2D])
        self.cmd(0xB3, [0x01, 0x2C, 0x2D, 0x01, 0x2C, 0x2D])
        self.cmd(0xB4, [0x07])
        self.cmd(0xC0, [0xA2, 0x02, 0x84])            # power
        self.cmd(0xC1, [0xC5])
        self.cmd(0xC2, [0x0A, 0x00])
        self.cmd(0xC3, [0x8A, 0x2A])
        self.cmd(0xC4, [0x8A, 0xEE])
        self.cmd(0xC5, [0x0E])
        self.cmd(0x20)                                # colours not inverted
        self.cmd(0x36, [0xC8])                        # orientation + BGR order
        self.cmd(0x3A, [0x05])                        # 16-bit colour
        self.cmd(0xE0, [0x02, 0x1C, 0x07, 0x12, 0x37, 0x32, 0x29, 0x2D,
                        0x29, 0x25, 0x2B, 0x39, 0x00, 0x01, 0x03, 0x10])
        self.cmd(0xE1, [0x03, 0x1D, 0x07, 0x06, 0x2E, 0x2C, 0x29, 0x2D,
                        0x2E, 0x2E, 0x37, 0x3F, 0x00, 0x00, 0x02, 0x10])
        self.cmd(0x13); time.sleep_ms(10)             # normal mode
        self.cmd(0x29); time.sleep_ms(100)            # display on
        self.bl(1)                                    # backlight on

    def show(self):
        x0, y0 = self.x_off, self.y_off
        self.cmd(0x2A, [0, x0, 0, x0 + WIDTH - 1])
        self.cmd(0x2B, [0, y0, 0, y0 + HEIGHT - 1])
        self.cmd(0x2C)
        self.cs(0)
        self.dc(1)
        self.spi.write(self.buf)
        self.cs(1)

    def big_text(self, s, x, y, color, scale=2):
        # framebuf text is 8x8; draw it bigger by scaling pixel by pixel
        tmp = bytearray(8 * 8 * 2)
        fb = framebuf.FrameBuffer(tmp, 8, 8, framebuf.RGB565)
        for i, ch in enumerate(s):
            fb.fill(0)
            fb.text(ch, 0, 0, 1)
            for yy in range(8):
                for xx in range(8):
                    if fb.pixel(xx, yy):
                        self.fill_rect(x + (i * 8 + xx) * scale, y + yy * scale, scale, scale, color)
