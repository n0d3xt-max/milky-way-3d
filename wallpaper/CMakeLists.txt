cmake_minimum_required(VERSION 3.16)
project(galaxy-wallpaper LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_AUTOMOC ON)

find_package(Qt6 REQUIRED COMPONENTS Widgets Network WebEngineWidgets)
find_package(LayerShellQt REQUIRED)

add_executable(galaxy-wallpaper main.cpp)

target_link_libraries(galaxy-wallpaper PRIVATE
    Qt6::Widgets
    Qt6::Network
    Qt6::WebEngineWidgets
    LayerShellQt::Interface
)
