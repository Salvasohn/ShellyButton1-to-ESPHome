# Original Shelly Button1 application

The project studies the stock Gen1 firmware for **SHBTN-2**. The baseline is the exact RC build identified on the tested device, not the current contents of its flash.

| Subsystem | Role |
| --- | --- |
| [Original files](files/README.md) | File inventory, hashes and flash layout (no firmware download locations) |
| [Reverse engineering](reverse-engineering/README.md) | Reproducible offline tools, read-only stock diagnostics and technical evidence |
| [Software architecture](software-architecture/README.md) | Reconstructed ESP8266/STM32 responsibilities, protocol paths and boot behavior |

Stock binaries and private device dumps are not redistributed. The code and documentation expose the relevant facts and allow anyone with an authorized matching package to repeat the analysis.
