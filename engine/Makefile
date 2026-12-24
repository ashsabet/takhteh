# apt install clang lld make
CXX = clang++
.PHONY: all wasm
all: train wasm
train: train.cpp engine.h
	$(CXX) -O3 -march=native -ffast-math -mprefer-vector-width=512 -std=c++17 -pthread train.cpp -o train
../public/ai/engine.wasm: wasm.cpp engine.h
	$(CXX) --target=wasm32 -O3 -ffast-math -msimd128 -std=c++17 -nostdlib -fno-exceptions -fno-rtti -fno-builtin -fno-threadsafe-statics \
	  -Wl,--no-entry -Wl,--export-dynamic -Wl,-z,stack-size=1048576 -fvisibility=hidden -o $@ wasm.cpp
wasm: ../public/ai/engine.wasm
