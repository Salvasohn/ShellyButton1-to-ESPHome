"""Experimental SHBTN-2 manual STM32 probe (ESP8266 Arduino only)."""
import esphome.codegen as cg
import esphome.config_validation as cv
from esphome.const import CONF_ID

DEPENDENCIES = ["esp8266"]
CONF_ALLOW_HARDWARE_PROBE = "allow_hardware_probe"
shbtn2_ns = cg.esphome_ns.namespace("shbtn2_spi_diag")
Shbtn2Stm32 = shbtn2_ns.class_("Shbtn2Stm32", cg.Component)

CONFIG_SCHEMA = cv.All(
    cv.Schema({
        cv.GenerateID(): cv.declare_id(Shbtn2Stm32),
        cv.Optional(CONF_ALLOW_HARDWARE_PROBE, default=False): cv.boolean,
    }).extend(cv.COMPONENT_SCHEMA),
    cv.only_with_arduino,
)

async def to_code(config):
    var = cg.new_Pvariable(config[CONF_ID])
    await cg.register_component(var, config)
    cg.add(var.set_allow_hardware_probe(config[CONF_ALLOW_HARDWARE_PROBE]))
